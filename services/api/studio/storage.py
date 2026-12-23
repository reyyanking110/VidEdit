import hashlib
import json
import shutil
from functools import lru_cache
from pathlib import Path, PurePosixPath
from uuid import uuid4

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from itsdangerous import URLSafeTimedSerializer

from .config import settings


class StorageUnavailable(RuntimeError):
    pass


def safe_key(key: str) -> str:
    path = PurePosixPath(key)
    if (
        path.is_absolute()
        or not path.parts
        or any(x in (".", "..", "") for x in path.parts)
        or "\\" in key
    ):
        raise ValueError("Invalid private object key.")
    return str(path)


def grants(salt: str):
    return URLSafeTimedSerializer(
        settings().signing_secret, salt=salt, signer_kwargs={"digest_method": hashlib.sha256}
    )


class LocalStorage:
    """Development storage. Streaming disk IO, private paths, no public static mount."""

    def __init__(self):
        self.root = settings().data_dir / "objects"
        self.uploads = settings().data_dir / "uploads"
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.uploads.mkdir(mode=0o700, parents=True, exist_ok=True)

    def path(self, key: str) -> Path:
        return self.root / safe_key(key)

    def begin(self, key: str, mime: str) -> str:
        upload_id = str(uuid4())
        (self.uploads / upload_id).mkdir()
        return upload_id

    def part_path(self, upload_id: str, number: int) -> Path:
        from uuid import UUID

        UUID(upload_id)
        if number < 1 or number > 10000:
            raise ValueError("Invalid multipart part.")
        return self.uploads / upload_id / f"{number:05}.part"

    def parts(self, key: str, upload_id: str) -> list[dict]:
        directory = self.part_path(upload_id, 1).parent
        if not directory.exists():
            return []
        result = []
        for path in sorted(directory.glob("*.part")):
            metadata = path.with_suffix(".json")
            if metadata.exists():
                result.append(
                    {
                        "number": int(path.stem),
                        "size": path.stat().st_size,
                        "etag": json.loads(metadata.read_text())["etag"],
                    }
                )
        return result

    def put_part(self, key: str, upload_id: str, number: int, path: Path) -> str:
        target = self.part_path(upload_id, number)
        target.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        with path.open("rb") as source:
            for block in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(block)
        etag = '"' + digest.hexdigest() + '"'
        pending = target.with_suffix(f".{uuid4()}.pending")
        metadata = target.with_suffix(f".{uuid4()}.metadata")
        try:
            shutil.copyfile(path, pending)
            pending.replace(target)
            metadata.write_text(json.dumps({"etag": etag}))
            metadata.replace(target.with_suffix(".json"))
        finally:
            pending.unlink(missing_ok=True)
            metadata.unlink(missing_ok=True)
        return etag

    def complete(self, key: str, upload_id: str, parts: list[dict]):
        target = self.path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_suffix(".assembling")
        with temporary.open("wb") as output:
            for part in parts:
                with self.part_path(upload_id, part["number"]).open("rb") as source:
                    shutil.copyfileobj(source, output, 1024 * 1024)
        temporary.replace(target)
        self.abort(key, upload_id)

    def abort(self, key: str, upload_id: str):
        shutil.rmtree(self.part_path(upload_id, 1).parent, ignore_errors=True)

    def exists(self, key: str) -> bool:
        return self.path(key).is_file()

    def size(self, key: str) -> int:
        return self.path(key).stat().st_size

    def download(self, key: str, destination: Path):
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(self.path(key), destination)

    def put(self, path: Path, key: str, mime: str):
        target = self.path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)

    def delete(self, key: str):
        self.path(key).unlink(missing_ok=True)

    def delete_prefix(self, prefix: str):
        directory = self.path(prefix)
        if directory.is_dir():
            shutil.rmtree(directory)

    def health(self):
        return self.root.is_dir()


class S3Storage:
    def __init__(self):
        cfg = settings()
        args = dict(
            region_name=cfg.s3_region,
            aws_access_key_id=cfg.s3_access_key,
            aws_secret_access_key=cfg.s3_secret_key,
            config=Config(
                signature_version="s3v4",
                s3={"addressing_style": "path"},
                retries={"mode": "standard", "max_attempts": 3},
            ),
        )
        self.client = boto3.client("s3", endpoint_url=cfg.s3_endpoint or None, **args)
        self.public = boto3.client(
            "s3", endpoint_url=cfg.s3_public_endpoint or cfg.s3_endpoint or None, **args
        )
        self.bucket = cfg.s3_bucket

    def begin(self, key: str, mime: str) -> str:
        return self.client.create_multipart_upload(
            Bucket=self.bucket, Key=safe_key(key), ContentType=mime
        )["UploadId"]

    def part_url(self, key: str, upload_id: str, number: int, expected_bytes: int):
        return self.public.generate_presigned_url(
            "upload_part",
            Params={
                "Bucket": self.bucket,
                "Key": safe_key(key),
                "UploadId": upload_id,
                "PartNumber": number,
                "ContentLength": expected_bytes,
            },
            ExpiresIn=900,
        )

    def parts(self, key: str, upload_id: str) -> list[dict]:
        result = []
        for page in self.client.get_paginator("list_parts").paginate(
            Bucket=self.bucket, Key=safe_key(key), UploadId=upload_id
        ):
            result.extend(
                {"number": p["PartNumber"], "etag": p["ETag"], "size": p["Size"]}
                for p in page.get("Parts", [])
            )
        return result

    def put_part(self, key: str, upload_id: str, number: int, path: Path) -> str:
        with path.open("rb") as source:
            return self.client.upload_part(
                Bucket=self.bucket,
                Key=safe_key(key),
                UploadId=upload_id,
                PartNumber=number,
                Body=source,
                ContentLength=path.stat().st_size,
            )["ETag"]

    def complete(self, key: str, upload_id: str, parts: list[dict]):
        self.client.complete_multipart_upload(
            Bucket=self.bucket,
            Key=safe_key(key),
            UploadId=upload_id,
            MultipartUpload={
                "Parts": [{"PartNumber": p["number"], "ETag": p["etag"]} for p in parts]
            },
        )

    def abort(self, key: str, upload_id: str):
        try:
            self.client.abort_multipart_upload(
                Bucket=self.bucket, Key=safe_key(key), UploadId=upload_id
            )
        except ClientError as error:
            if error.response["Error"]["Code"] != "NoSuchUpload":
                raise

    def exists(self, key: str) -> bool:
        try:
            self.size(key)
            return True
        except ClientError as error:
            if error.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
                return False
            raise

    def size(self, key: str) -> int:
        return self.client.head_object(Bucket=self.bucket, Key=safe_key(key))["ContentLength"]

    def download(self, key: str, destination: Path):
        from boto3.s3.transfer import TransferConfig

        destination.parent.mkdir(parents=True, exist_ok=True)
        self.client.download_file(
            self.bucket,
            safe_key(key),
            str(destination),
            Config=TransferConfig(max_concurrency=2, multipart_chunksize=8 * 1024**2),
        )

    def put(self, path: Path, key: str, mime: str):
        from boto3.s3.transfer import TransferConfig

        self.client.upload_file(
            str(path),
            self.bucket,
            safe_key(key),
            ExtraArgs={"ContentType": mime},
            Config=TransferConfig(max_concurrency=2, multipart_chunksize=8 * 1024**2),
        )

    def download_url(
        self, key: str, filename: str, mime: str, attachment: bool, ttl: int | None = None
    ):
        from urllib.parse import quote

        disposition = "attachment" if attachment else "inline"
        return self.public.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self.bucket,
                "Key": safe_key(key),
                "ResponseCacheControl": "private, no-store",
                "ResponseContentType": mime,
                "ResponseContentDisposition": f"{disposition}; filename*=UTF-8''{quote(filename)}",
            },
            ExpiresIn=ttl or settings().download_ttl_seconds,
        )

    def delete(self, key: str):
        self.client.delete_object(Bucket=self.bucket, Key=safe_key(key))

    def delete_prefix(self, prefix: str):
        for page in self.client.get_paginator("list_objects_v2").paginate(
            Bucket=self.bucket, Prefix=safe_key(prefix).rstrip("/") + "/"
        ):
            objects = [{"Key": x["Key"]} for x in page.get("Contents", [])]
            if objects:
                self.client.delete_objects(
                    Bucket=self.bucket, Delete={"Objects": objects, "Quiet": True}
                )

    def health(self):
        self.client.head_bucket(Bucket=self.bucket)
        return True


@lru_cache
def storage():
    return S3Storage() if settings().storage_backend == "s3" else LocalStorage()
