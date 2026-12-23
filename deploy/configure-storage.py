"""Explicit local-storage bootstrap, never run against unrelated user buckets."""

import json
import os
import sys
from pathlib import Path

import boto3
from botocore.client import Config
from botocore.exceptions import ClientError

if sys.argv[1] == "identity":
    target = Path("/config/s3.json")
    # This identity is only for the dedicated local deployment. External production
    # providers should use their own bucket-scoped IAM policies, not a root key.
    identity = {
        "identities": [
            {
                "name": "video-studio-local",
                "credentials": [
                    {
                        "accessKey": os.environ["STUDIO_S3_ACCESS_KEY"],
                        "secretKey": os.environ["STUDIO_S3_SECRET_KEY"],
                    }
                ],
                "actions": ["Admin", "Read", "List", "Write", "Tagging"],
            }
        ]
    }
    target.write_text(json.dumps(identity))
    target.chmod(0o644)  # dedicated private named volume, read by non-root storage
elif sys.argv[1] == "bucket":
    bucket = os.environ.get("STUDIO_S3_BUCKET", "ai-video-studio")
    client = boto3.client(
        "s3",
        endpoint_url=os.environ["STUDIO_S3_ENDPOINT"],
        region_name="us-east-1",
        aws_access_key_id=os.environ["STUDIO_S3_ACCESS_KEY"],
        aws_secret_access_key=os.environ["STUDIO_S3_SECRET_KEY"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )
    try:
        client.head_bucket(Bucket=bucket)
    except ClientError as error:
        if error.response["Error"]["Code"] not in ("404", "NoSuchBucket", "NotFound"):
            raise
        client.create_bucket(Bucket=bucket)
    origins = json.loads(os.environ["STUDIO_ALLOWED_ORIGINS"])
    client.put_bucket_cors(
        Bucket=bucket,
        CORSConfiguration={
            "CORSRules": [
                {
                    "AllowedOrigins": origins,
                    "AllowedMethods": ["GET", "PUT", "HEAD"],
                    "AllowedHeaders": ["*"],
                    "ExposeHeaders": ["ETag", "Content-Length", "Content-Range"],
                    "MaxAgeSeconds": 900,
                }
            ]
        },
    )
    # No anonymous identity or public bucket policy is created.
    print(
        "Dedicated private bucket and explicit frontend CORS configured. Verify the S3 contract tests before production use."
    )
else:
    raise SystemExit("Use identity or bucket.")
