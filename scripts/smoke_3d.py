"""End-to-end WebGL2 3D FPS browser verification for Wall Siege.

Serves `dist-siege/` from a temporary local HTTP server on 127.0.0.1, drives
Chromium with SwiftShader WebGL2 via Python Playwright, validates gameplay via
`window.__wall3d` + DOM assertions, and captures full-window screenshots.

Usage:
    python scripts/smoke_3d.py [--dist dist-siege] [--shots <dir>]
    uv run --with playwright python scripts/smoke_3d.py --shots <dir>
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import sys
import threading
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright


def find_chromium_executable() -> str | None:
    """Return explicit WALL_CHROMIUM, or None to use Playwright's bundled Chromium."""
    env = os.environ.get("WALL_CHROMIUM")
    if env and Path(env).exists():
        return env
    return None


def start_static_server(root: Path) -> tuple[http.server.ThreadingHTTPServer, str]:
    """Serve `root` over loopback on an ephemeral port in a background daemon thread."""
    if not (root / "siege.html").is_file():
        raise FileNotFoundError(f"Expected built bundle at {root / 'siege.html'}")

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            pass

    handler = functools.partial(QuietHandler, directory=str(root))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}/siege.html"


def wait_frames(page: Page, count: int = 4) -> None:
    """Wait for `count` requestAnimationFrame ticks to render."""
    page.evaluate(
        """(n) => new Promise(resolve => {
            let i = 0;
            const step = () => { if (++i >= n) resolve(); else requestAnimationFrame(step); };
            requestAnimationFrame(step);
        })""",
        count,
    )


def get_state(page: Page) -> dict[str, Any]:
    return page.evaluate("() => window.__wall3d.getState()")


def sample_canvas_non_blank(page: Page) -> dict[str, Any]:
    """Verify WebGL2 context is alive and rendered canvas is non-blank / varied."""
    # Capture canvas element PNG bytes via Playwright and inspect pixel variance using
    # a 2D offscreen copy in-browser so we don't depend on Pillow.
    return page.evaluate(
        """() => {
            const canvas = document.getElementById('world');
            if (!canvas) return { ok: false, reason: 'missing #world canvas' };
            const gl = canvas.getContext('webgl2');
            if (!gl) return { ok: false, reason: 'no webgl2 context' };
            if (gl.isContextLost()) return { ok: false, reason: 'webgl2 context lost' };
            const w = canvas.width, h = canvas.height;
            if (w < 100 || h < 100) return { ok: false, reason: `canvas too small: ${w}x${h}` };
            // Copy through an offscreen 2D canvas (works with preserveDrawingBuffer=false right after rAF
            // if drawn synchronously, or fallback to readPixels after forcing a read inside rAF).
            return new Promise(resolve => {
                requestAnimationFrame(() => {
                    const tmp = document.createElement('canvas');
                    tmp.width = 64;
                    tmp.height = 36;
                    const ctx = tmp.getContext('2d');
                    ctx.drawImage(canvas, 0, 0, 64, 36);
                    const data = ctx.getImageData(0, 0, 64, 36).data;
                    let sum = 0, min = 255, max = 0, nonZero = 0;
                    const colors = new Set();
                    for (let i = 0; i < data.length; i += 4) {
                        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
                        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
                        sum += lum;
                        if (lum < min) min = lum;
                        if (lum > max) max = lum;
                        if (a > 0 && (r > 4 || g > 4 || b > 4)) nonZero++;
                        colors.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
                    }
                    const px = data.length / 4;
                    resolve({
                        ok: nonZero > px * 0.5 && (max - min) > 20 && colors.size >= 8,
                        width: w,
                        height: h,
                        meanLum: Number((sum / px).toFixed(1)),
                        minLum: Number(min.toFixed(1)),
                        maxLum: Number(max.toFixed(1)),
                        uniqueQuantizedColors: colors.size,
                        nonZeroRatio: Number((nonZero / px).toFixed(3)),
                    });
                });
            });
        }"""
    )


def aim_at_collapse_keystone(page: Page) -> dict[str, Any]:
    """Sweep pitch/yaw around lane 1 to aim squarely at a collapse_out keystone brick."""
    page.evaluate("() => window.__wall3d.lookAtLane(1)")
    wait_frames(page, 3)
    state = get_state(page)
    pick = state["lastPickSummary"]
    if pick.get("hitType") == "brick" and pick.get("stressLevel") == "collapse_out" and pick.get("withinReach"):
        return state

    # Sweep centered on lane 1 (yaw ~ 0, pitch looking slightly downward at row 1 bricks)
    for yaw in [0.0, -0.15, 0.15, -0.3, 0.3, -0.45, 0.45]:
        for pitch in [-0.32, -0.25, -0.38, -0.18, -0.45, -0.12, -0.52]:
            page.evaluate("([y, p]) => window.__wall3d.setYawPitch(y, p)", [yaw, pitch])
            wait_frames(page, 2)
            state = get_state(page)
            pick = state["lastPickSummary"]
            if (
                pick.get("hitType") == "brick"
                and pick.get("aimLane") == 1
                and pick.get("withinReach")
                and pick.get("stressLevel") == "collapse_out"
            ):
                return state
    raise AssertionError(f"Could not aim at a collapse_out keystone brick on lane 1; last pick={pick}")


def aim_at_any_lane_brick(page: Page, lane: int = 1) -> dict[str, Any]:
    """Sweep to find any reachable brick in `lane` to widen a gap if needed."""
    for yaw in [0.0, -0.25, 0.25, -0.5, 0.5, -0.7, 0.7]:
        for pitch in [-0.30, -0.42, -0.18, -0.55, -0.08]:
            page.evaluate("([y, p]) => window.__wall3d.setYawPitch(y, p)", [yaw, pitch])
            wait_frames(page, 2)
            state = get_state(page)
            pick = state["lastPickSummary"]
            if pick.get("hitType") == "brick" and pick.get("aimLane") == lane and pick.get("withinReach"):
                return state
    raise AssertionError(f"Could not aim at any reachable brick on lane {lane}")


def run_smoke(dist_dir: Path, shot_dir: Path) -> dict[str, Any]:
    shot_dir.mkdir(parents=True, exist_ok=True)
    server, url = start_static_server(dist_dir)
    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_requests: list[str] = []
    context_lost: list[str] = []
    shots: dict[str, str] = {}

    try:
        with sync_playwright() as pl:
            launch_kwargs: dict[str, Any] = {
                "headless": True,
                "args": [
                    "--enable-unsafe-swiftshader",
                    "--disable-dev-shm-usage",
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                ],
            }
            exe = find_chromium_executable()
            if exe:
                launch_kwargs["executable_path"] = exe

            try:
                browser = pl.chromium.launch(**launch_kwargs)
            except Exception:
                # Fallback to system Chrome/Edge if Playwright's default revision isn't present.
                fallback_paths = [
                    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                ]
                chosen = next((p for p in fallback_paths if Path(p).exists()), None)
                if not chosen:
                    raise
                launch_kwargs["executable_path"] = chosen
                browser = pl.chromium.launch(**launch_kwargs)

            context = browser.new_context(viewport={"width": 1280, "height": 820})
            page = context.new_page()
            page.set_default_timeout(30000)

            page.on(
                "console",
                lambda msg: console_errors.append(f"[{msg.type}] {msg.text}")
                if msg.type == "error"
                else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "response",
                lambda r: failed_requests.append(f"{r.status} {r.url}")
                if r.status >= 400
                else None,
            )
            page.on("dialog", lambda d: d.accept())

            page.goto(url, wait_until="domcontentloaded")
            # Wait for 3D board + __wall3d hook to initialize
            page.wait_for_function("() => Boolean(window.__wall3d) && document.getElementById('boot')?.hidden === true")
            page.evaluate(
                """() => {
                    window.__contextLostCount = 0;
                    document.getElementById('world')?.addEventListener('webglcontextlost', () => {
                        window.__contextLostCount++;
                    });
                }"""
            )
            wait_frames(page, 8)

            # 1. Verify WebGL2 scene renders non-blank and getState works
            canvas_check = sample_canvas_non_blank(page)
            assert canvas_check["ok"], f"WebGL2 canvas blank or invalid: {canvas_check}"
            ready_state = get_state(page)
            assert ready_state["mode"] == "ready", f"Expected ready mode, got {ready_state['mode']}"

            # 2. Start game -> playing mode
            page.evaluate("() => window.__wall3d.startGame()")
            wait_frames(page, 6)
            play_state = get_state(page)
            assert play_state["mode"] == "playing", f"Expected playing mode, got {play_state['mode']}"

            # Screenshot 1: First-person rampart view
            shot1 = shot_dir / "01-fps-rampart.png"
            page.screenshot(path=str(shot1))
            shots["fps_rampart"] = str(shot1.resolve())

            # Let enemies advance briefly toward the wall foot so outward collapse crushes them
            deadline = time.time() + 10.0
            while time.time() < deadline:
                st = get_state(page)
                if st["frame"] >= 90:
                    break
                time.sleep(0.08)

            # 3. Aim at Stage 1 middle keystone brick -> verify collapse preview in #crosshairHint
            preview_state = aim_at_collapse_keystone(page)
            hint_text = page.locator("#crosshairHint").inner_text().strip()
            assert "外塌" in hint_text, f"Expected collapse preview in #crosshairHint, got: {hint_text!r}"
            assert preview_state["lastPickSummary"]["stressLevel"] == "collapse_out"

            # Screenshot 2: Collapse preview on middle keystone
            shot2 = shot_dir / "02-collapse-preview.png"
            page.screenshot(path=str(shot2))
            shots["collapse_preview"] = str(shot2.resolve())

            # Pull keystone -> triggers 0.6s crack telegraph -> outward collapse
            pulled = page.evaluate("() => window.__wall3d.pullHovered()")
            assert pulled, "pullHovered() returned False"

            # Wait ~0.25s into the 0.6s telegraph and capture crack-telegraph/action shot
            time.sleep(0.25)
            wait_frames(page, 2)
            shot2b = shot_dir / "03-collapse-action.png"
            page.screenshot(path=str(shot2b))
            shots["collapse_action"] = str(shot2b.resolve())

            # Wait for collapse to resolve (tacticalStats.collapses >= 1)
            collapse_state = get_state(page)
            deadline = time.time() + 12.0
            while time.time() < deadline:
                collapse_state = get_state(page)
                if collapse_state["tacticalStats"].get("collapses", 0) >= 1:
                    break
                time.sleep(0.1)
            assert (
                collapse_state["tacticalStats"].get("collapses", 0) >= 1
            ), f"Expected collapses >= 1, got {collapse_state['tacticalStats']}"
            # Give a few frames for kills/damage to register
            wait_frames(page, 6)
            collapse_state = get_state(page)
            assert (
                collapse_state["kills"] >= 1 or collapse_state["tacticalStats"].get("collapseKills", 0) >= 1
            ), f"Expected outward collapse to kill/crush enemies, got kills={collapse_state['kills']}, stats={collapse_state['tacticalStats']}"

            # 4. Opening a gap unlocks a heavy weapon and firing it succeeds
            def find_unlocked_weapon(st: dict[str, Any]) -> dict[str, Any] | None:
                for w in st["weaponStatuses"]:
                    if w["unlocked"] and w["cooldownRemaining"] == 0 and st["reserve"] >= w["reserveCost"]:
                        return w
                return None

            # Ensure we are aiming at lane 1 where we opened the gap
            page.evaluate("() => window.__wall3d.lookAtLane(1)")
            wait_frames(page, 3)
            st = get_state(page)
            unlocked_weapon = find_unlocked_weapon(st)
            # If the collapse didn't yet open a qualifying weapon gap, pull up to 2 more bricks in lane 1
            for _ in range(3):
                if unlocked_weapon:
                    break
                aim_at_any_lane_brick(page, lane=1)
                page.evaluate("() => window.__wall3d.pullHovered()")
                wait_frames(page, 6)
                st = get_state(page)
                unlocked_weapon = find_unlocked_weapon(st)
            assert unlocked_weapon is not None, f"No gap heavy weapon unlocked on lane 1: {st['weaponStatuses']}, reserve={st['reserve']}"

            weapon_id = unlocked_weapon["weapon"]
            fired = page.evaluate("(id) => window.__wall3d.fireWeapon(id)", weapon_id)
            assert fired, f"fireWeapon({weapon_id!r}) returned False"
            wait_frames(page, 4)
            after_fire = get_state(page)
            assert (
                after_fire["weaponReady"][weapon_id] > after_fire["frame"]
            ), f"Weapon {weapon_id} did not enter cooldown after firing"

            # 5. Toggle setTactical(true) -> Tactical Overhead view
            page.evaluate("() => window.__wall3d.setTactical(true)")
            wait_frames(page, 6)
            tac_state = get_state(page)
            assert tac_state["tacticalMode"] is True, "tacticalMode did not become True"
            assert page.locator("#tacticalBadge").is_visible(), "#tacticalBadge should be visible in tactical view"

            shot3 = shot_dir / "04-tactical-overhead.png"
            page.screenshot(path=str(shot3))
            shots["tactical_overhead"] = str(shot3.resolve())

            page.evaluate("() => window.__wall3d.setTactical(false)")
            wait_frames(page, 3)

            # 6. Open Workshop -> verify 4 templates, 6 elements, gap weapons & collapse drill
            page.evaluate("() => window.__wall3d.openWorkshop()")
            wait_frames(page, 4)
            ws_state = get_state(page)
            assert ws_state["mode"] == "workshop", f"Expected workshop mode, got {ws_state['mode']}"
            assert page.locator("#workshop").is_visible(), "#workshop should be visible"

            templates = page.evaluate(
                """() => [...new Set([...document.querySelectorAll('#workshop [data-action^="template:"]')].map(el => el.dataset.action))]"""
            )
            elements = page.evaluate(
                """() => [...new Set([...document.querySelectorAll('#workshop [data-action^="element:"]')].map(el => el.dataset.action))]"""
            )
            gap_text = page.locator("#workshop .gapWeapons").first.inner_text().strip()
            assert len(templates) == 4, f"Expected 4 templates, got {templates}"
            assert len(elements) == 6, f"Expected 6 elements, got {elements}"
            assert len(gap_text) > 0, "Expected non-empty .gapWeapons panel in workshop"

            # Click collapse drill and verify .collapseResult updates cleanly
            page.locator('#workshop [data-action="collapse"]').first.click()
            wait_frames(page, 2)
            drill_text = page.locator("#workshop .collapseResult").first.inner_text().strip()
            assert "坠落" in drill_text, f"Expected collapse drill output, got: {drill_text!r}"

            shot4 = shot_dir / "05-workshop.png"
            page.screenshot(path=str(shot4), full_page=True)
            shots["workshop"] = str(shot4.resolve())

            # Final WebGL context loss & error check
            lost_count = page.evaluate("() => window.__contextLostCount || 0")
            if lost_count:
                context_lost.append(f"webglcontextlost fired {lost_count} time(s)")

            browser.close()

        assert not console_errors, f"Console errors: {console_errors} (HTTP>=400: {failed_requests})"
        assert not page_errors, f"Page errors: {page_errors}"
        assert not context_lost, f"WebGL context lost: {context_lost}"

        return {
            "ok": True,
            "canvas": canvas_check,
            "previewHint": hint_text,
            "collapseStats": collapse_state["tacticalStats"],
            "collapseKills": collapse_state["kills"],
            "firedWeapon": weapon_id,
            "workshopTemplates": len(templates),
            "workshopElements": len(elements),
            "drillOutput": drill_text.splitlines()[0] if drill_text else "",
            "shots": shots,
        }
    finally:
        server.shutdown()
        server.server_close()


def main() -> int:
    parser = argparse.ArgumentParser(description="WebGL2 3D FPS smoke test for Wall Siege")
    parser.add_argument("--dist", type=Path, default=Path("dist-siege"), help="Built siege output directory")
    parser.add_argument(
        "--shots",
        type=Path,
        default=Path(os.environ.get("WALL_SCREENSHOT_DIR", "tmp-shots")),
        help="Directory to save verification screenshots",
    )
    args = parser.parse_args()
    result = run_smoke(args.dist.resolve(), args.shots.resolve())
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
