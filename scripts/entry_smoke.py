"""Serve the staged Pages directory at /wall/ and exercise both entry points."""

import os
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect


def check(browser, origin):
    errors = []
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(origin)
    page.locator('[href="classic.html"]').click()
    page.locator("#scene canvas").first.wait_for()
    page.get_by_role("button", name="五波守城").click()
    page.locator("#begin").click()
    page.locator("#rules").click()
    expect(page.locator("#guide")).to_be_visible()
    page.keyboard.press("Escape")
    page.close()
    context = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
    )
    phone = context.new_page()
    phone.on("pageerror", lambda error: errors.append(str(error)))
    phone.on("dialog", lambda dialog: dialog.accept())
    phone.goto(origin)
    assert phone.evaluate("document.body.scrollWidth <= innerWidth")
    for link in phone.locator("a").all():
        assert link.bounding_box()["height"] >= 44
    phone.locator('[href="classic.html?view=2d"]').tap()
    phone.locator("#begin").wait_for()
    assert phone.locator("#scene canvas:visible").evaluate("el => !!el.getContext('2d')")
    phone.get_by_role("button", name="教学一").tap()
    expect(phone.locator("#begin")).not_to_be_visible()
    phone.go_back()
    phone.locator('[href="siege.html?mode=2d"]').tap()
    phone.locator("#attack:enabled").wait_for()
    assert phone.locator("#world").evaluate("el => !!el.getContext('2d')")
    phone.go_back()
    phone.locator('[href="siege.html"]').tap()
    phone.locator("#attack:enabled").wait_for()
    assert phone.locator("#world").evaluate("el => !!el.getContext('webgl2')")
    field = phone.locator("#marks").bounding_box()
    assert abs(field["width"] / field["height"] - 26 / 14.5) < 0.001
    assert phone.locator("body").evaluate("(b) => b.scrollWidth <= innerWidth")
    for button in phone.locator("[data-lane]").all():
        rect = button.bounding_box()
        assert min(rect["width"], rect["height"]) >= 36
    phone.locator("#attack").tap()
    phone.locator('[data-lane="1"]').tap()
    session = phone.context.new_cdp_session(phone)
    point = {"x": 195, "y": field["y"] + field["height"] * 0.33 + 40}
    session.send(
        "Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [point]}
    )
    expect(phone.locator("#count")).not_to_have_text("72", timeout=10000)
    session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    # Reproduce GPU context loss after firing. Pausing must preserve live ammo
    # and targets; only an explicit reload should return to the checkpoint.
    lost = phone.locator("#world").evaluate("""canvas => {
        const ext=canvas.getContext("webgl2").getExtension("WEBGL_lose_context")
        if (!ext) return false
        ext.loseContext()
        return true
    }""")
    if lost:
        expect(phone.locator("#viewNote")).to_be_visible()
        expect(phone.locator("#modal")).to_contain_text("轻量 2D")
        assert phone.locator("#world").evaluate("el => !!el.getContext('2d')")
        assert int(phone.locator("#count").inner_text()) < 72
        phone.locator('[data-do="back"]').tap()
        expect(phone.locator("#modal")).not_to_be_visible()
        print("Live WebGL loss -> paused 2D, checkpoint preserved")
    phone.reload()
    phone.locator('[data-do="confirm"]').tap()
    phone.locator('[data-do="back"]').tap()
    phone.locator('[data-do="resume"]').tap()
    expect(phone.locator("#count")).to_have_text("72")
    print("Classic and 390x844 touch, reload and resume passed", field)
    # Two real tabs share the campaign slot. A stale tab must notice the
    # newer game even before its next write, and never roll it back.
    other = phone.context.new_page()
    other.on("pageerror", lambda error: errors.append(str(error)))
    other.goto(origin + "siege.html?mode=2d")
    other.locator('[data-do="confirm"]').tap()
    other.locator('[data-do="new"]').tap()
    expect(phone.locator("#saveWarning")).to_contain_text("其他页面")
    snapshot = "localStorage.getItem('wall.siege.campaign')"
    latest = other.evaluate(snapshot)
    phone.bring_to_front()
    phone.locator("#attack").tap()
    expect(phone.locator("#saveWarning")).to_be_visible()
    assert phone.evaluate(snapshot) == latest
    phone.reload()
    phone.locator('[data-do="resume"]').tap()
    expect(phone.locator("#saveWarning")).not_to_be_visible()
    assert phone.evaluate(snapshot) == latest
    print("Stale tab stopped saving and reloaded the newer campaign")
    assert not errors, errors


with TemporaryDirectory() as folder, sync_playwright() as pl:
    (Path(folder) / "wall").symlink_to(
        Path("dist-pages").resolve(), target_is_directory=True
    )

    def handler(*args, **kwargs):
        return SimpleHTTPRequestHandler(*args, directory=folder, **kwargs)

    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pl.chromium.launch(
            executable_path=os.environ.get("WALL_CHROMIUM"),
            args=["--enable-unsafe-swiftshader"],
        )
        try:
            check(browser, f"http://127.0.0.1:{server.server_port}/wall/")
        finally:
            browser.close()
            server.shutdown()
