import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.models.manager import ModelManager, ModelPackSpec, PackAsset


def test_model_manager_catalog_and_delete(tmp_path):
    tiny_dir = tmp_path / "tinyasr"
    piper_dir = tmp_path / "piper"
    tiny_dir.mkdir()
    piper_dir.mkdir()

    fake_file = piper_dir / "demo.onnx"
    fake_json = piper_dir / "demo.onnx.json"
    fake_file.write_bytes(b"onnx-data")
    fake_json.write_text("{}", encoding="utf-8")

    spec = ModelPackSpec(
        id="piper-demo",
        name="Piper Demo",
        category="tts",
        engine="piper",
        model_ref="demo",
        language="en-US",
        size_bytes=9,
        description="Test pack",
        assets=[
            PackAsset(filename="demo.onnx", url="https://example.com/demo.onnx"),
            PackAsset(filename="demo.onnx.json", url="https://example.com/demo.onnx.json"),
        ],
    )
    mgr = ModelManager(catalog=[spec], tinyasr_dir=tiny_dir, piper_dir=piper_dir)

    assert mgr.is_installed("piper-demo") is True
    assert mgr.get_piper_model_path("demo") == fake_file
    listed = mgr.list_packs()
    assert len(listed) == 1
    assert listed[0].installed is True

    assert mgr.delete_pack("piper-demo") is True
    assert mgr.is_installed("piper-demo") is False
    assert mgr.get_piper_model_path("demo") is None


def test_models_api_unknown_pack_404():
    client = TestClient(app)
    res = client.get("/api/models")
    assert res.status_code == 200
    body = res.json()
    assert "models" in body and "engines" in body
    ids = {m["id"] for m in body["models"]}
    assert {
        "tinyasr-en",
        "tinyasr-hi",
        "tinyasr-indic-east",
        "tinyasr-indic-south",
        "tinyasr-vad",
        "piper-hi-rohan",
    }.issubset(ids)

    rohan = next(m for m in body["models"] if m["id"] == "piper-hi-rohan")
    assert rohan["preview_url"] and rohan["sample_input"]

    dl = client.post("/api/models/nonexistent-pack/download")
    assert dl.status_code == 404
    rm = client.delete("/api/models/nonexistent-pack")
    assert rm.status_code == 404
    pv = client.get("/api/models/nonexistent-pack/preview")
    assert pv.status_code == 404
    tst = client.post("/api/models/nonexistent-pack/test")
    assert tst.status_code == 404

    bad_custom = client.post("/api/models/custom", json={"name": "Empty", "category": "tts"})
    assert bad_custom.status_code == 400


def test_custom_local_path_pack_add_persist_and_remove(tmp_path):
    custom_file = tmp_path / "my_voice.onnx"
    custom_file.write_bytes(b"custom-onnx-bytes")
    registry = tmp_path / "custom_packs.json"

    mgr = ModelManager(catalog=[], custom_packs_file=registry, custom_dir=tmp_path / "custom")
    added = mgr.add_custom_pack(
        name="My Local Voice",
        category="tts",
        engine="piper",
        language="hi-IN",
        local_path=str(custom_file),
    )
    assert added.is_custom is True
    assert added.installed is True
    assert added.local_path == str(custom_file.resolve())
    assert added.size_bytes == len(b"custom-onnx-bytes")
    assert mgr.get_piper_model_path(added.model_ref) == custom_file.resolve()

    reloaded = ModelManager(catalog=[], custom_packs_file=registry, custom_dir=tmp_path / "custom")
    listed = reloaded.list_packs()
    assert len(listed) == 1
    assert listed[0].id == added.id
    assert listed[0].is_custom is True
    assert listed[0].installed is True

    assert reloaded.delete_pack(added.id) is True
    assert reloaded.list_packs() == []
    # External user file must remain untouched
    assert custom_file.is_file()


def test_custom_url_pack_and_validation(tmp_path):
    registry = tmp_path / "custom_packs.json"
    mgr = ModelManager(catalog=[], custom_packs_file=registry, custom_dir=tmp_path / "custom")

    with pytest.raises(ValueError):
        mgr.add_custom_pack(name="No Source", category="stt", engine="custom")

    with pytest.raises(ValueError):
        mgr.add_custom_pack(
            name="Missing File",
            category="stt",
            engine="tinyasr",
            local_path=str(tmp_path / "missing.gz"),
        )

    pack = mgr.add_custom_pack(
        name="Custom URL Voice",
        category="tts",
        engine="piper",
        download_url="https://example.com/voices/custom.onnx",
        config_url="https://example.com/voices/custom.onnx.json",
    )
    assert pack.is_custom is True
    assert pack.installed is False
    assert isinstance(pack.engine_available, bool)

    assert mgr.delete_pack(pack.id) is True
    assert mgr.get_pack(pack.id) is None
