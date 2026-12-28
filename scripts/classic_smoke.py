"""Check the staged classic entry offline with WebGL disabled and real replay files."""
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def exercise(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.context.set_offline(True)
    page.goto(Path("dist-pages/index.html").resolve().as_uri())
    page.locator('[href="classic.html"]').click()
    page.locator("#begin").wait_for()
    expect(page.locator("#view")).to_be_disabled()
    assert page.locator("#scene canvas:visible").evaluate("el => !!el.getContext('2d')")
    page.locator("#begin").click()
    page.locator("#end").click()
    expect(page.locator("#wave")).to_have_text("第 2 / 5 波")
    expect(page.locator("#options")).to_be_enabled()
    wall = page.locator("#count").inner_text()
    page.locator("#options").click()
    with page.expect_download() as download:
        page.locator("#save").click()
    replay = download.value.path().read_bytes()
    data = json.loads(replay)
    assert data["level"] == "siege" and len(data["actions"]) == 1
    page.keyboard.press("Escape")
    page.locator("#restart").click()
    expect(page.locator("#wave")).to_have_text("第 1 / 5 波")
    page.locator("#options").click()

    def restore(content):
        with page.expect_file_chooser() as chooser:
            page.locator("#load").click()
        chooser.value.set_files({"name": "classic.json", "mimeType": "application/json", "buffer": content})

    restore(b'{"version":"unknown"}')
    expect(page.locator("#error")).to_contain_text("无法读取")
    expect(page.locator("#wave")).to_have_text("第 1 / 5 波")
    restore(replay)
    expect(page.locator("#settings")).not_to_be_visible()
    expect(page.locator("#wave")).to_have_text("第 2 / 5 波")
    expect(page.locator("#count")).to_have_text(wall)
    expect(page.locator("#detail")).to_contain_text("已恢复录像")
    assert not errors, errors
    print("Classic no-WebGL replay restored", data["version"], "wave 2, bricks", wall)


with sync_playwright() as pl:
    browser = pl.chromium.launch(
        executable_path=os.environ.get("WALL_CHROMIUM"), args=["--disable-webgl"]
    )
    try:
        exercise(browser.new_page(viewport={"width": 1280, "height": 820}))
    finally:
        browser.close()
