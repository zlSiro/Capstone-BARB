"""Tests unitarios de almacenamiento persistente de imágenes (avisos y OTs).

Cubren la capa genérica de storage (Supabase REST con mocks + fallback a disco)
y los endpoints/servicios de fotos de avisos y OTs sin requerir red ni BD.
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import httpx
import pytest
import pytest_asyncio
from fastapi import HTTPException, UploadFile

from barb.core.config import settings
from barb.routers import work_orders
from barb.services import document_storage as storage
from barb.services.document_storage import (
    StorageError,
    delete_storage_file,
    read_storage_file,
    save_storage_file,
)
from barb.services.files import read_ot_photo

PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"


@pytest_asyncio.fixture
async def sin_supabase(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "upload_dir", tmp_path)
    monkeypatch.setattr(settings, "supabase_url", "")
    monkeypatch.setattr(settings, "supabase_service_role_key", "")
    return tmp_path


@pytest_asyncio.fixture
async def con_supabase_falso(monkeypatch):
    almacen: dict[str, tuple[bytes, str | None]] = {}
    llamadas: list[dict] = []

    async def _fake_request(method, object_path, *, content=None, content_type=None):
        llamadas.append({"method": method, "path": object_path, "content_type": content_type})
        if method == "POST":
            almacen[object_path] = (content or b"", content_type)
            return httpx.Response(200)
        if method == "GET":
            if object_path not in almacen:
                return httpx.Response(404)
            data, ctype = almacen[object_path]
            return httpx.Response(200, content=data, headers={"content-type": ctype or "application/octet-stream"})
        if method == "DELETE":
            if object_path not in almacen:
                return httpx.Response(404)
            del almacen[object_path]
            return httpx.Response(200)
        return httpx.Response(405)

    monkeypatch.setattr(settings, "supabase_url", "https://fake.supabase.co")
    monkeypatch.setattr(settings, "supabase_service_role_key", "fake-service-role")
    monkeypatch.setattr(storage, "_supabase_request", _fake_request)
    return almacen, llamadas


@pytest.mark.asyncio
async def test_storage_generico_en_disco_guarda_lee_y_borra(sin_supabase):
    ruta = await save_storage_file("avisos/12/foto.png", PNG, "image/png")
    assert ruta == "avisos/12/foto.png"
    assert (sin_supabase / "avisos" / "12" / "foto.png").read_bytes() == PNG

    assert await read_storage_file("avisos/12/foto.png") == PNG
    await delete_storage_file("avisos/12/foto.png")
    assert await read_storage_file("avisos/12/foto.png") is None


@pytest.mark.asyncio
async def test_storage_generico_en_supabase_guarda_lee_y_borra(con_supabase_falso):
    almacen, llamadas = con_supabase_falso

    ruta = await save_storage_file("work-orders/OT-2026-0001/ot_abc.png", PNG, "image/png")
    assert ruta == "work-orders/OT-2026-0001/ot_abc.png"
    assert ruta in almacen

    assert await read_storage_file(ruta) == PNG
    await delete_storage_file(ruta)
    assert await read_storage_file(ruta) is None
    assert [c["method"] for c in llamadas] == ["POST", "GET", "DELETE", "GET"]


@pytest.mark.asyncio
async def test_storage_rechaza_rutas_con_traversal(sin_supabase):
    with pytest.raises(StorageError):
        await save_storage_file("../secreto.png", PNG, "image/png")
    with pytest.raises(StorageError):
        await read_storage_file("../../etc/passwd")


@pytest.mark.asyncio
async def test_read_storage_error_500_lanza_storage_error(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "https://fake.supabase.co")
    monkeypatch.setattr(settings, "supabase_service_role_key", "fake")

    async def _fail(*_args, **_kwargs):
        return httpx.Response(500)

    monkeypatch.setattr(storage, "_supabase_request", _fail)
    with pytest.raises(StorageError, match="HTTP 500"):
        await read_storage_file("avisos/1/x.png")


@pytest.mark.asyncio
async def test_read_ot_photo_soporta_ruta_relativa_y_absoluta_heredada(sin_supabase):
    await save_storage_file("work-orders/OT-1/a.png", PNG, "image/png")
    assert await read_ot_photo("work-orders/OT-1/a.png", sin_supabase) == PNG

    legacy = sin_supabase / "work-orders" / "OT-2" / "legacy.png"
    legacy.parent.mkdir(parents=True, exist_ok=True)
    legacy.write_bytes(PNG)
    assert await read_ot_photo(str(legacy), sin_supabase) == PNG

    fuera = sin_supabase.parent / "fuera.png"
    assert await read_ot_photo(str(fuera), sin_supabase) is None


@pytest.mark.asyncio
async def test_endpoint_get_work_order_photo_devuelve_imagen_y_valida_visibilidad(monkeypatch, con_supabase_falso):
    await save_storage_file("work-orders/OT-2026-0010/ot_1.png", PNG, "image/png")

    monkeypatch.setattr(
        work_orders,
        "fetch_work_order_row",
        AsyncMock(return_value={"ot_id": 10, "numero_ot": "OT-2026-0010"}),
    )
    monkeypatch.setattr(
        work_orders,
        "fetch_one",
        AsyncMock(return_value={"content_type": "image/png", "file_path": "work-orders/OT-2026-0010/ot_1.png"}),
    )

    resp = await work_orders.get_work_order_photo(
        "OT-2026-0010", 1, {"usuario_id": 1, "rol": "supervisor", "empresa_id": 1}
    )
    assert resp.status_code == 200
    assert resp.body == PNG
    assert resp.media_type == "image/png"
    assert resp.headers["x-content-type-options"] == "nosniff"

    # OT no visible -> 404
    monkeypatch.setattr(work_orders, "fetch_work_order_row", AsyncMock(return_value=None))
    with pytest.raises(HTTPException) as exc:
        await work_orders.get_work_order_photo("OT-2026-0010", 1, {"usuario_id": 2, "rol": "tecnico", "empresa_id": 1})
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_avisos_guardar_foto_usa_storage_persistente(con_supabase_falso):
    from io import BytesIO

    from barb.routers.avisos import _guardar_foto

    almacen, _ = con_supabase_falso
    archivo = UploadFile(file=BytesIO(PNG), filename="falla.png", headers={"content-type": "image/png"})
    ruta, cols = await _guardar_foto(77, PNG, archivo)

    assert ruta.startswith("avisos/77/aviso_77_")
    assert cols["foto_ruta"] == ruta
    assert almacen[ruta][0] == PNG
