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
            aim(
                ([1, 0, 1, 2] if n in (2, 4) else [1, 0, 2])[
                    t % (4 if n in (2, 4) else 3)
                ]
            )
            if t % 9 == 0:
                p.keyboard.press("Space")
            if t == 1:
                p.keyboard.press("Space")  # deliberately try once during cooldown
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
        settled = p.locator("#modal").inner_text()
        p.reload()
        p.locator("#modal.resume").wait_for()
        assert "已获胜" in p.locator("#modal").inner_text()
        click('[data-do="resume"]')
        assert p.locator("#modal").inner_text() == settled
        click(['[data-prize="shards"]', '[data-prize="repair"]', '[data-do="work"]'][i])
    sample = p.locator('[data-action="sample0"]')
    assert "开战即抽底" in p.locator(".forecast").inner_text()
    forecast = sample.locator("em").inner_text()
    assert "击破" in forecast
    sample.focus()
    p.keyboard.press("Enter")
    assert forecast in p.locator(".forecast").inner_text()
    assert sample.evaluate("(el) => el === document.activeElement")
    click('[data-slot="0,0"]')
    click('[data-action="lock"]')
    click('[data-slot="1,6"]')

    print("shop", p.locator(".recipeTitle").inner_text())
    assert "穿甲连爆" in p.locator(".recipeTitle").inner_text()
    p.reload()
    click('[data-do="resume"]')
    assert "穿甲连爆" in p.locator(".recipeTitle").inner_text()
    assert p.locator(".protected").count() == 2
    p.keyboard.press("Control+z")
    assert p.locator(".protected").count() == 1
    click('[data-slot="0,0"]')
    click('[data-action="lock"]')
    click('[data-slot="1,6"]')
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
    assert "铁冠王单体 · 右路" in p.locator(".forecast").inner_text()
    click('[data-action="trial"]')
    for i in range(13):
        p.clock.fast_forward(150)
    print("trial", p.locator("#mission").inner_text(), errors)
    assert "铁冠王单体" in p.locator("#mission").inner_text()
    assert "右路" in p.locator("#mission").inner_text()
    p.keyboard.press("Escape")
    click('[data-action="deploy"]')
    # Verify the ready-screen shortcut against the workshop calculation,
    # then retry to preserve the existing full-campaign comparison.
    click("[data-opening]")
    for _ in range(4):
        p.clock.fast_forward(150)
    report = p.locator("#volley").inner_text()
    damage, kills = [part.split()[0] for part in forecast.split(" · ")]
    assert f"击破 {kills} · {damage} 伤害" in report, (forecast, report)
    assert p.locator("#count").inner_text() == "80"
    p.keyboard.press("KeyP")
    click('[data-do="retry"]')
    stage(3)
    print("finish", p.locator("#modal").inner_text(), errors)
    assert "四战全胜" in p.locator("#modal").inner_text()
    assert "同奖励路线最佳" in p.locator(".bestLine").inner_text()
    p.locator('[name="topic"]').select_option("source")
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
            assert payload["helpWanted"] == "source"
            first = payload["rounds"][0]["controls"]
            assert first["firstCombo"] is not None and first["firstThrow"] is not None
            assert first["coolingCombo"] >= 1
            assert first["firing"] >= first["empty"] >= 0
            assert payload["edits"] >= 4 and payload["lastRound"]["combos"]
    click('[data-do="daily"]')
    assert p.locator(".block").count() == 96
    p.locator('select[name="formation"]').select_option("summon")
    assert "拦下 2 人" in p.locator(".forecast").inner_text()
    click('[data-action="trial"]')
    for _ in range(8):
        p.clock.fast_forward(150)
    assert "打断成功" in p.locator("#mission").inner_text()
    click("#attack")
    assert p.locator(".block").count() == 96
    # At the seeded day's first summon, reserve the ice stack and hit
    # the king directly. Do not inject combat state or change his HP.
    click('[data-action="deploy"]')
    click("#attack")
    arena = p.locator("#marks").bounding_box()
    # Protect the outer ice column from the initial guard rush.
    p.mouse.move(arena["x"] + arena["width"] / 2, arena["y"] + arena["height"] * 0.4)
    p.mouse.down()
    for _ in range(36):
        p.clock.fast_forward(150)
    p.mouse.up()
    for _ in range(24):
        p.clock.fast_forward(150)
    print("before summon", p.locator("#desk").inner_text(), p.locator("#boss").inner_text())
    assert "可打断" in p.locator("#mission").inner_text()
    # The center skull and king overlap. Use the player's explicit target,
    # not a screen coordinate that may hit the skull one tick later.
    click("[data-king]:enabled")
    assert "发射" in p.locator("#volley").inner_text()
    for _ in range(8):
        p.clock.fast_forward(150)
    print("live interruption", p.locator("#alert").inner_text())
    assert "打断召唤" in p.locator("#alert").inner_text()
    p.keyboard.press("KeyP")
    click('[data-do="work"]')
    p.set_viewport_size({"width": 390, "height": 844})
    assert p.locator("body").evaluate("(el) => el.scrollWidth <= innerWidth")
    bar = p.locator(".deploy").bounding_box()
    assert bar["height"] + bar["y"] <= 845
    click('[data-action="recipePane"]')
    assert p.locator(".recipeTitle").bounding_box()["y"] < 600
    click('[data-action="rack"]')
    assert p.locator(".wallLine").first.bounding_box()["y"] < 100
    p.set_viewport_size({"width": 1280, "height": 820})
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
    assert "路召唤" in p.locator("#boss").inner_text()
    p.keyboard.press("KeyP")
    click('[data-do="campaign"]')
    click('[data-do="resume"]')
    assert p.locator("#count").inner_text() == "84"
    click("#modeLink")
    click('[data-do="resume"]')
    stage(4)
    assert "每日挑战" in p.locator("#modal").inner_text()
    print("daily final", p.locator("#modal").inner_text())
    best = p.locator(".bestLine").inner_text()
    assert "本日最佳" in best and "纪录首炮" in best
    p.reload()
    p.locator("#modal.resume").wait_for()
    assert "本日最佳" in p.locator(".bestLine").inner_text()
    click('[data-do="resume"]')
    p.keyboard.press("KeyP")
    click('[data-do="work"]')
    before = p.locator(".wallLine").all_inner_texts()
    click('[data-action="best"]')
    assert p.locator(".collectionBook input").input_value() in best
    assert p.locator(".wallLine").all_inner_texts() == before

    # UTC rollover never replaces the open draft. Entering the next challenge
    # must create a separate slot and leave the old blueprint reproducible.
    old_url = p.url
    old_key = "wall.siege.daily." + old_url.split("#daily-")[1]
    old_save = p.evaluate("key => localStorage.getItem(key)", old_key)
    assert old_save and "2026-01-01" in p.locator("#steps").inner_text()
    assert p.locator("#todayLink").is_hidden()
    p.clock.fast_forward(86_400_000)
    assert p.locator(".wallLine").all_inner_texts() == before
    assert "2026-01-02" in p.locator("#todayLink").inner_text()
    click("#todayLink")
    assert "2026-01-02" in p.locator("#steps").inner_text()
    assert p.locator(".block").count() == 96
    assert p.evaluate("key => localStorage.getItem(key)", old_key) == old_save
    assert p.url != old_url
    p.goto(old_url)
    p.reload()
    p.locator("#modal.resume").wait_for()
    assert "挑战今天" in p.locator("#modal").inner_text()
    click('[data-do="resume"]')
    assert p.locator(".wallLine").all_inner_texts() == before
    click('[data-action="deploy"]')
    p.keyboard.press("KeyP")
    click('[data-do="campaign"]')
    click('[data-do="resume"]')
    print("daily -> restored campaign", p.locator("#mission").inner_text())
    assert not errors
    b.close()
