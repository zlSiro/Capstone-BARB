from __future__ import annotations

import logging
import uuid
from pathlib import Path

import anyio
from fastapi import HTTPException, UploadFile

from barb.core.db import fetch_all, transaction
from barb.services.document_storage import delete_storage_file, read_storage_file, save_storage_file

logger = logging.getLogger("barb.files")

ALLOWED_IMAGE_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024


def is_valid_image(content: bytes, content_type: str) -> bool:
    """
    La imagen declarada coincide con su contenido (firma del archivo). El `Content-Type` lo manda el cliente: sin esta
    comprobación se podría subir cualquier cosa etiquetada como imagen.
    """
    content_type = (content_type or "").strip().lower()
    if content_type == "image/jpeg":
        return content.startswith(b"\xff\xd8\xff")
    if content_type == "image/png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    if content_type == "image/webp":
        return content[:4] == b"RIFF" and content[8:12] == b"WEBP"
    return False


async def store_upload_file(file: UploadFile, destination_dir: Path, prefix: str) -> dict:
    original_name = Path(file.filename or "file").name
    suffix = Path(original_name).suffix.lower() or ".bin"
    file_id = uuid.uuid4().hex
    stored_name = f"{prefix}_{file_id}{suffix}"
    stored_path = destination_dir / stored_name

    content = await file.read()

    def _write() -> None:
        with stored_path.open("wb") as buffer:
            buffer.write(content)

    await anyio.to_thread.run_sync(_write)

    return {
        "file_id": file_id,
        "stored_name": stored_name,
        "stored_path": stored_path,
        "original_name": original_name,
    }


async def save_ot_photos(numero_ot: str, ot_id: int, images: list[UploadFile], upload_dir: Path) -> list[dict]:
    saved_photos: list[dict] = []
    if not images:
        return saved_photos

    try:
        async with transaction() as cur:
            for image in images:
                content_type = (image.content_type or "").strip().lower()
                if content_type not in ALLOWED_IMAGE_CONTENT_TYPES:
                    raise HTTPException(status_code=415, detail="Solo se permiten imágenes JPEG, PNG o WEBP.")

                content = await image.read()
                if len(content) > MAX_IMAGE_BYTES:
                    raise HTTPException(status_code=413, detail="La imagen supera el máximo de 5 MB.")
                if not is_valid_image(content, content_type):
                    raise HTTPException(status_code=415, detail="El archivo no es una imagen válida.")

                original_name = Path(image.filename or "file").name
                suffix = Path(original_name).suffix.lower() or ".bin"
                stored_name = f"ot_{uuid.uuid4().hex}{suffix}"
                object_path = await save_storage_file(f"work-orders/{numero_ot}/{stored_name}", content, content_type)
                await cur.execute(
                    """
                    INSERT INTO ot_foto (ot_id, file_name, original_name, content_type, file_path)
                    VALUES (%(ot_id)s, %(file_name)s, %(original_name)s, %(content_type)s, %(file_path)s)
                    RETURNING ot_foto_id, created_at
                    """,
                    {
                        "ot_id": ot_id,
                        "file_name": stored_name,
                        "original_name": original_name,
                        "content_type": content_type,
                        "file_path": object_path,
                    },
                )
                row = await cur.fetchone()
                saved_photos.append({
                    "id": int(row["ot_foto_id"]),
                    "ot_id": ot_id,
                    "file_name": stored_name,
                    "original_name": original_name,
                    "content_type": content_type,
                    "file_path": object_path,
                    "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
                })
    except Exception:
        for photo in saved_photos:
            try:
                await delete_storage_file(photo["file_path"])
            except Exception:
                pass
        raise

    return saved_photos


async def attach_existing_photo_to_ot(
    numero_ot: str, ot_id: int, source: str | Path, original_name: str, content_type: str, upload_dir: Path
) -> dict | None:
    """
    Copia una foto ya guardada (la de un aviso de falla) al almacenamiento de la OT y la registra en `ot_foto`, para que
    la OT nazca con la evidencia que reportó la planta. Devuelve la foto registrada, o None si el archivo de origen ya no existe.
    """
    if isinstance(source, Path):
        if source.is_absolute():
            content = await anyio.to_thread.run_sync(source.read_bytes) if source.is_file() else None
        else:
            content = await read_storage_file(source.as_posix())
        suffix = source.suffix.lower() or ".bin"
    else:
        content = await read_storage_file(source)
        suffix = Path(source).suffix.lower() or ".bin"

    if content is None:
        logger.warning("La foto del aviso ya no está disponible (%s); la OT %s se crea sin ella.", source, numero_ot)
        return None

    stored_name = f"ot_{uuid.uuid4().hex}{suffix}"
    object_path = await save_storage_file(f"work-orders/{numero_ot}/{stored_name}", content, content_type)

    try:
        async with transaction() as cur:
            await cur.execute(
                """
                INSERT INTO ot_foto (ot_id, file_name, original_name, content_type, file_path)
                VALUES (%(ot_id)s, %(file_name)s, %(original_name)s, %(content_type)s, %(file_path)s)
                RETURNING ot_foto_id
                """,
                {
                    "ot_id": ot_id,
                    "file_name": stored_name,
                    "original_name": original_name,
                    "content_type": content_type,
                    "file_path": object_path,
                },
            )
            row = await cur.fetchone()
    except Exception:
        try:
            await delete_storage_file(object_path)
        except Exception:
            pass
        raise
    return {"id": int(row["ot_foto_id"]), "file_name": stored_name, "file_path": object_path}


async def read_ot_photo(file_path: str, upload_dir: Path) -> bytes | None:
    """Lee los bytes de una foto de OT desde Supabase Storage / disco local (incluye rutas absolutas heredadas)."""
    if not file_path:
        return None
    candidate = Path(file_path)
    if candidate.is_absolute():
        base = upload_dir.resolve()
        resolved = candidate.resolve()
        if not resolved.is_relative_to(base) or not resolved.is_file():
            return None
        return await anyio.to_thread.run_sync(resolved.read_bytes)
    return await read_storage_file(file_path)


async def delete_ot_files(ot_id: int, upload_dir: Path) -> None:
    rows = await fetch_all(
        "SELECT file_path FROM ot_foto WHERE ot_id = %(ot_id)s",
        {"ot_id": ot_id},
    )
    for row in rows:
        path = row.get("file_path")
        if not path:
            continue
        try:
            candidate = Path(path)
            if candidate.is_absolute():
                candidate.unlink(missing_ok=True)
            else:
                await delete_storage_file(path)
        except Exception:
            continue

    ot_dir = upload_dir / "work-orders"
    if ot_dir.exists():
        for child in ot_dir.iterdir():
            if child.is_dir() and not any(child.iterdir()):
                try:
                    child.rmdir()
                except Exception:
                    pass
