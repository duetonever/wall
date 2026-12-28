"""Exercise first-time touch controls offline without WebGL or a saved game."""
import datetime
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def exercise(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.context.set_offline(True)
    base = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)
    page.clock.install(time=base)
    page.goto(Path("play/siege.html").resolve().as_uri())
    field = page.locator("#marks")
    attack = page.locator("#attack")
    alert = page.locator("#alert")
    expect(attack).to_be_enabled()
    assert page.locator("#world").evaluate("el => !!el.getContext('2d')")
    page.clock.pause_at(base + datetime.timedelta(seconds=30))

    def tap(button):
        rect = button.bounding_box()
        assert rect, button
        x, y = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2
        assert button.evaluate("(el, p) => el.contains(document.elementFromPoint(...p))", [x, y])
        page.touchscreen.tap(x, y)
        page.clock.run_for(80)

    ready_rect = field.bounding_box()
    tap(page.locator('[data-lane="2"]'))
    expect(page.locator("#loadout")).to_contain_text("右路取材")
    tap(attack)
    expect(alert).to_contain_text("按住中路")
    rect = field.bounding_box()
    assert abs(rect["y"] - ready_rect["y"]) < 1
    session = page.context.new_cdp_session(page)

    def finger(event, lane=None):
        points = []
        if lane is not None:
            x = rect["x"] + rect["width"] * (0.5 + (lane - 1) * 6.3 / 26)
            points.append({"x": x, "y": rect["y"] + rect["height"] * 0.33 + 40})
        session.send("Input.dispatchTouchEvent", {"type": event, "touchPoints": points})

    finger("touchStart", 1)
    page.clock.run_for(96)
    expect(alert).to_contain_text("点「抽底」")
    finger("touchMove", 0)
    page.clock.run_for(48)
    finger("touchEnd")
    tap(attack)
    assert "发射" in page.locator("#volley").inner_text(), page.locator("#arena").inner_text()
    page.clock.run_for(600)
    expect(page.locator("#volley")).to_contain_text("击破 3")
    expect(alert).to_contain_text("冷却")
    assert int(page.locator('[data-lane="2"] span').inner_text()) <= 19
    assert page.locator('[data-lane="0"] span').inner_text() == "24"
    assert page.evaluate("scrollY") == 0
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    tap(page.locator("#pause"))
    tap(page.locator('[data-do="retry"]'))
    expect(page.locator("#count")).to_have_text("72")
    tap(attack)
    tap(attack)
    expect(alert).to_contain_text("按住敌阵")
    expect(page.locator("#count")).to_have_text("68")
    assert not errors, errors
    print("Touch first battle, both lesson orders, cross-lane supply and retry passed")


with sync_playwright() as pl:
    browser = pl.chromium.launch(
        executable_path=os.environ.get("WALL_CHROMIUM"),
        args=["--disable-webgl"],
    )
    try:
        exercise(browser.new_page(
            viewport={"width": 390, "height": 844}, has_touch=True,
            is_mobile=True, device_scale_factor=2,
        ))
    finally:
        browser.close()
