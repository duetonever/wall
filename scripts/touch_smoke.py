"""Exercise first-time touch controls offline without WebGL or a saved game."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def exercise(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.context.set_offline(True)
    page.goto(Path("play/siege.html").resolve().as_uri())
    field = page.locator("#marks")
    attack = page.locator("#attack")
    alert = page.locator("#alert")
    expect(attack).to_be_enabled()
    assert page.locator("#world").evaluate("el => !!el.getContext('2d')")
    ready_rect = field.bounding_box()
    page.locator('[data-lane="2"]').tap()
    expect(page.locator("#loadout")).to_contain_text("右路取材")
    attack.tap()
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
    expect(alert).to_contain_text("点「抽底」")
    finger("touchMove", 0)
    finger("touchEnd")
    attack.tap()
    expect(page.locator("#volley")).to_contain_text("击破")
    expect(alert).to_contain_text("冷却")
    assert int(page.locator('[data-lane="2"] span').inner_text()) <= 19
    assert page.locator('[data-lane="0"] span').inner_text() == "24"
    assert page.evaluate("scrollY") == 0
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    page.locator("#pause").tap()
    page.locator('[data-do="retry"]').tap()
    expect(page.locator("#count")).to_have_text("72")
    attack.tap()
    attack.tap()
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
