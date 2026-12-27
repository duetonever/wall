"""Offline, no-WebGL end-to-end campaign. Optional Python Playwright 1.45+.
Run from repository root after npm run release:siege. Set WALL_CHROMIUM
to an installed Chromium executable or use playwright install chromium.
The test uses an isolated profile and advances only the browser clock.
"""

import os
from playwright.sync_api import sync_playwright
import json
from pathlib import Path
import datetime

with sync_playwright() as pl:
    webgl = os.environ.get("WALL_3D") == "1"
    b = pl.chromium.launch(
        executable_path=os.environ.get("WALL_CHROMIUM"),
        args=[
            "--enable-unsafe-swiftshader" if webgl else "--disable-webgl",
            "--disable-dev-shm-usage",
        ],
    )
    p = b.new_page(viewport={"width": 1280, "height": 820})
    p.set_default_timeout(30000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("dialog", lambda d: d.accept())
    p.context.set_offline(True)
    base = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)
    p.clock.install(time=base)
    p.goto(Path("play/siege.html").resolve().as_uri())
    p.locator("#attack:enabled").wait_for()
    assert p.locator("#world").evaluate("el => !!el.getContext('webgl2')") == webgl
    p.clock.pause_at(base + datetime.timedelta(seconds=60))

    def click(selector):
        p.locator(selector).click(force=True)
        p.clock.fast_forward(100)

    def stage(n):
        click("#attack")
        field = p.locator("#marks").bounding_box()
        x, y = field["x"], field["y"]

        def aim(lane):
            p.mouse.move(
                x + field["width"] * (0.5 + (lane - 1) * 6.3 / 26),
                y + field["height"] * 0.38,
            )

        aim(1)
        p.mouse.down()
        for t in range(110):
            if p.locator("#modal").is_visible():
                break
            aim(([1, 0, 1, 2] if n == 2 else [1, 0, 2])[t % (4 if n == 2 else 3)])
            if t % 9 == 0:
                p.keyboard.press("Space")
            for i in range(3):
                p.clock.fast_forward(160)
        p.mouse.up()
        print(n, p.locator("#modal").inner_text()[:100], errors, flush=True)
        assert (
            p.locator("#modal").is_visible()
            and "失守" not in p.locator("#modal").inner_text()
        )

    for i in range(3):
        stage(i)
        click(['[data-prize="shards"]', '[data-prize="repair"]', '[data-do="work"]'][i])
    click('[data-action="sample0"]')
    click('[data-slot="0,0"]')
    click('[data-action="lock"]')
    click('[data-slot="1,6"]')

    print("shop", p.locator(".recipeTitle").inner_text())
    assert "穿甲连爆" in p.locator(".recipeTitle").inner_text()
    p.reload()
    click('[data-do="resume"]')
    assert "穿甲连爆" in p.locator(".recipeTitle").inner_text()
    assert p.locator(".protected").count() == 2
    click('[data-action="copy"]')
    assert p.locator(".collectionBook input").input_value() == "W1-重火火弹"
    p.locator(".collectionBook input").fill("W1-火重火弹")
    click('[data-action="import"]')
    click('[data-action="paste"]')
    assert "跳跃震爆" in p.locator(".recipeTitle").inner_text()
    p.keyboard.press("Control+z")
    assert "穿甲连爆" in p.locator(".recipeTitle").inner_text()
    p.locator('select[name="formation"]').select_option("king")
    p.locator('select[name="aim"]').select_option("2")
    click('[data-action="trial"]')
    for i in range(13):
        p.clock.fast_forward(150)
    print("trial", p.locator("#mission").inner_text(), errors)
    assert "铁冠王单体" in p.locator("#mission").inner_text()
    assert "右路" in p.locator("#mission").inner_text()
    p.keyboard.press("Escape")
    click('[data-action="deploy"]')
    stage(3)
    print("finish", p.locator("#modal").inner_text(), errors)
    assert "四战全胜" in p.locator("#modal").inner_text()
    for command in ("export", "card"):
        with p.expect_download() as download:
            click(f'[data-do="{command}"]')
        data = download.value.path().read_bytes()
        if command == "card":
            assert data.startswith(b"\x89PNG")
        else:
            payload = json.loads(data)
            assert (
                payload["stage"] == 4
                and payload["result"] == "won"
                and len(payload["rounds"]) == 4
            )
            assert payload["edits"] >= 4 and payload["lastRound"]["combos"]
    click('[data-do="daily"]')
    assert p.locator(".block").count() == 96
    click('[data-slot="0,7"]')
    click('[data-action="first"]')
    p.reload()
    click('[data-do="resume"]')
    assert p.locator('.protected [data-slot="0,7"]').count() == 1
    click('[data-action="deploy"]')
    assert p.locator("#count").inner_text() == "96"
    click("#attack")
    p.keyboard.press("Space")
    for _ in range(45):
        p.clock.fast_forward(160)
    assert "霜冠王" in p.locator("#boss").inner_text()
    p.keyboard.press("KeyP")
    click('[data-do="campaign"]')
    click('[data-do="resume"]')
    assert p.locator("#count").inner_text() == "84"
    print("daily -> restored campaign", p.locator("#mission").inner_text())
    assert not errors
    b.close()
