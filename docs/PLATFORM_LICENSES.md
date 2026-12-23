# Dependency/model licenses and distribution boundary

Recorded 2026-12-23. Exact application versions are pinned in `apps/web/package-lock.json`, `services/api/pyproject.toml` and `requirements.lock`. [PLATFORM_DEPENDENCIES.json](PLATFORM_DEPENDENCIES.json) inventories all **71 locked CPU Python distributions**, their declared license metadata and SHA-256 of included license/notice files in the tested environment.

This is a source/metadata/license-text review, **not** a completed legal audit of every transitive/bundled native library, optional CUDA package or redistributed container. Do not describe every dependency as permissively licensed. Do not publish a worker binary/container bundle until the corresponding-source/notices and any copyleft requirements have been checked for that exact artifact. One 229,714-byte reviewed BlazeFace asset is vendored with Apache-2.0 license/provenance under `services/api/studio/assets/blazeface/`; no other model weights are committed.

## Primary application dependencies

| Component / selected version                                           | Reviewed declared license / evidence                                                                                                                                          |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js 16.5.3, React/React DOM 19.2.0                                 | MIT; exact installed package license texts retained in `apps/web/public/licenses/`                                                                                            |
| Lucide React 0.468.0                                                   | ISC; installed license retained                                                                                                                                               |
| DM Sans / Fontsource 5.2.8                                             | SIL Open Font License 1.1, not MIT; exact font copyright/license retained                                                                                                     |
| TypeScript 5.9.3                                                       | Apache-2.0; build tool                                                                                                                                                        |
| Tailwind/PostCSS integration 4.3.5                                     | MIT; build tool                                                                                                                                                               |
| FastAPI 0.168.4 / Pydantic 2.14.4 / SQLAlchemy 2.1.10 / Alembic 1.20.1 | MIT; pinned wheel metadata/license files inventoried                                                                                                                          |
| Uvicorn 0.58.0 / Celery 5.7.0 / itsdangerous 2.2.0                     | BSD-family (BSD-3-Clause for Uvicorn/Celery); included license texts inventoried                                                                                              |
| psycopg / psycopg-binary 3.3.11                                        | **LGPL-3.0-only** per exact wheel metadata; binary distributions have additional bundled-library obligations. Not claimed MIT.                                                |
| Python Redis client 8.2.1                                              | MIT; this is separate from the Redis server's license                                                                                                                         |
| boto3/botocore 1.45.7                                                  | Apache-2.0; S3 integration uses the installed library, not a custom signing implementation                                                                                    |
| argon2-cffi 25.1.0                                                     | MIT; password hashing uses the established library                                                                                                                            |
| NumPy 1.26.4                                                           | BSD-family plus bundled numerical-library notices; full included license text is relevant, not only the first metadata line                                                   |
| OpenCV contrib wheel 4.11.0.86                                         | Apache-2.0 code; its `LICENSE-3RD-PARTY.txt` covers bundled libraries including additional licenses. Native Qt/FFmpeg packaging is not covered by the headline license alone. |
| PyAV 16.1.0                                                            | BSD-3-Clause wrapper, with separate FFmpeg/native-library licensing                                                                                                           |
| Pillow 13.0.0                                                          | MIT-CMU, plus codec-library notices                                                                                                                                           |
| imageio-ffmpeg 0.8.2                                                   | BSD-2-Clause **wrapper**, not the license of its bundled FFmpeg executable                                                                                                    |
| MediaPipe Tasks 0.10.35                                                | Apache-2.0 code, with bundled/transitive notices retained in their wheels                                                                                                     |
| Matplotlib 3.11.2                                                      | Its PSF-style Matplotlib license; not relabelled MIT                                                                                                                          |

`/THIRD_PARTY_NOTICES.txt` in the Next frontend links its retained direct-runtime/font notices. Python/node packages and system packages retain their own license files in the runtime distribution. The inventory's metadata assertions do not remove those requirements or prove that an image-tracing step preserved every notice. Review any final image/bundle before redistribution.

## Infrastructure

- **Redis server 7.2.17:** selected source commit `89b55829d24d05de8c791b9567a24067f67424e4`, source `COPYING` reviewed as BSD-3-Clause. `deploy/redis.Dockerfile` builds that exact codeload archive, checks SHA-256 `d1bc90960bf25dae0d63da6d0ae354f282189bd0f293e7bd848e270e6c71b310` and retains COPYING. It does not silently substitute the differently licensed Redis 8 server.
- **PostgreSQL 18.7:** PostgreSQL License; Docker image/OS/bundled components have their own notices. The native development wrapper's MIT license is not the PostgreSQL binary's entire audit.
- **SeaweedFS 4.59:** upstream Apache-2.0 license at tag 4.59 reviewed. A dedicated optional storage service is provided, not an anonymous/public-bucket configuration. The first CI private-provider contracts ran in `51362757852` (the enclosing suite failed two unrelated face-inference checks). A complete image/transitive audit and a fully passing platform workflow are separate gates.
- **Debian/Python/Node images:** selected version tags are recorded in Dockerfiles. Version tags are not immutable image digests or a fully hermetic OS-package snapshot. Record actual image digests and package/source inventories in a production release.

License/source evidence is obtainable from the exact upstream repositories/revisions, including:

- `https://github.com/redis/redis/blob/89b55829d24d05de8c791b9567a24067f67424e4/COPYING`
- `https://github.com/seaweedfs/seaweedfs/blob/4.59/LICENSE`
- `https://github.com/postgres/postgres/blob/REL_18_7/COPYRIGHT`
- The pinned PyPI metadata URLs and included license files listed in the CPU dependency inventory.

## FFmpeg / native binary obligations

The native sandbox uses the executable bundled by imageio-ffmpeg, reporting `n9.0.2-17-g2a571b6068-20260930` and `--enable-gpl --enable-version3`. **That binary is GPL/version-3 enabled**, not BSD simply because its Python wrapper is BSD. The Docker recipe selects Debian's FFmpeg and checks required filters, so its exact binary/version/build/source package can differ and must be recorded separately.

FFmpeg runs as a subprocess; that architectural choice does not waive redistribution requirements for a shipped FFmpeg binary. Retain notices, the relevant GPL/LGPL texts, exact corresponding-source/build-script availability and any required relinking/source obligations for FFmpeg, vid.stab, libx264, libass, Qt/OpenCV and other bundled libraries. A generic upstream URL or the older editor's license file is not by itself a completed corresponding-source offer for a new worker image. No prebuilt worker image or standalone FFmpeg executable is committed to this repository.

See the exact installed `opencv_contrib_python-4.11.0.86.dist-info/LICENSE-3RD-PARTY.txt`, PyAV/native-wheel notices and system `/usr/share/doc` metadata when auditing a container. The test environment's historical headless cv2 overlay must not be mistaken for proof of a clean wheel installation; the Docker recipe installs only the declared contrib distribution and its native dependencies.

## Exact model-weight licenses and limits

### Implemented and positively exercised: BlazeFace

- Weight origin: MediaPipe 0.10.21 `face_detection_short_range.tflite`, **229,714 bytes**. Runtime: MediaPipe Tasks **0.10.35**, independently versioned. The old Solutions/JAX/Protobuf stack is removed from the CPU lock.
- The exact weight bytes, full Apache-2.0 text and source-wheel metadata/checksums are retained under `services/api/studio/assets/blazeface/`. Runtime rejects a digest mismatch.
- SHA-256: `bbff11cebd1eb27a1e004cae0b0e63ec8c551cbf34a4451148b4908b8db3eca8`.
- Model-card/license evidence: `https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf`, Apache-2.0.
- Intended scope is short-range face detection. The application does not infer identity/sensitive attributes or claim general object/activity/crowd recognition.

### Optional, not yet downloaded/exercised in this session

- `Qwen/Qwen2.5-VL-7B-Instruct`, revision `cc594898137f460bfe9f0759e9844b3ce807cfb5`: exact model-card README reviewed as **Apache-2.0** at `https://huggingface.co/Qwen/Qwen2.5-VL-7B-Instruct/raw/cc594898137f460bfe9f0759e9844b3ce807cfb5/README.md`. Do not substitute another Qwen size/generation/model card and assume the same license.
- `Systran/faster-whisper-tiny`, revision `d90ca5fe260221311c53c58e660288d3deb8d356`: exact multilingual CTranslate2 model-card README reviewed as **MIT**, `https://huggingface.co/Systran/faster-whisper-tiny/raw/d90ca5fe260221311c53c58e660288d3deb8d356/README.md`.
- Optional runtime pins: PyTorch 2.16.0 has a composite license expression (Apache/BSD/MIT/ISC/Zlib/LLVM-exception components); Transformers 5.27.1/Accelerate 1.16.0 declare Apache-2.0, faster-whisper 1.2.1 MIT. These exact PyPI metadata records were read; the full resolved optional dependency/CUDA/VAD/native-library audit and clean runtime build remain unverified. CUDA/driver redistribution has its own terms.

Staging requires explicit operator review of the exact model card, a clean exact-revision Git/LFS checkout, actual weight files and a checksum inventory. Runtime loads local files only with remote code disabled. Model weights may still have accuracy, bias, use-scope and performance limits independent of their open-source license.

**Real-ESRGAN, DeepFilterNet and other restoration/super-resolution/audio weight sets are not integrated.** Their repository headline licenses are not sufficient evidence for a particular checkpoint. Those capabilities remain disabled until their exact assets/dependencies/licenses are selected, implemented and verified.

## Fixtures/media

- NASA astronaut photograph from scikit-image v0.24.0: `_fetchers.py` attributes it to NASA, “No known copyright restrictions, released into the public domain.” The pinned source/checksum and that scope are recorded by `scripts/make-platform-fixtures.py`. Derived quality/motion test clips are not represented as filmed camera or speech evidence.
- Independent Big Buck Bunny fixture: Blender Foundation, **CC BY 3.0**, downloaded only into ignored test fixtures; retain attribution if redistributing it or derived media. `scripts/download-independent-fixture.py` pins the exact bytes. Do not treat third-party test footage as app-owned production assets.
- No default background soundtrack is included in the new platform. Users must explicitly upload/select music they have rights to.

The historical browser editor ships its own separate notices for Mediabunny/AAC/demo assets. Those do not license or verify the new server platform's dependencies.

## Advisory checkpoint

A PyPI version-metadata review covers all 71 locked distributions. The migration removes the old vulnerable Protobuf dependency; **Pillow 13.0.0 still has an unresolved upstream advisory** in an ImageMath path the application does not invoke. See [PLATFORM_SECURITY.md](PLATFORM_SECURITY.md) for exact identifiers, exposure limits and release gates. License metadata and successful tests are not a claim of zero vulnerabilities.
