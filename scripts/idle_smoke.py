"""Count actual overlay paints at the offline 2D entry, using a fixed clock."""
import datetime
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path=os.environ.get("WALL_CHROMIUM"), args=["--disable-webgl"]
    )
    page = browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    page.context.set_offline(True)
    origin = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)
    page.clock.install(time=origin)
    page.add_init_script("""
        window.paints = 0
        const clear = CanvasRenderingContext2D.prototype.clearRect
        CanvasRenderingContext2D.prototype.clearRect = function(...args) {
            if (this.canvas.id === 'marks') window.paints++
            return clear.apply(this, args)
        }
    """)
    page.goto(Path("play/siege.html").resolve().as_uri())
    page.locator("#attack:enabled").wait_for()
    page.clock.pause_at(origin + datetime.timedelta(seconds=30))

    def paints(ms):
        page.evaluate("window.paints=0")
        page.clock.run_for(ms)
        return page.evaluate("window.paints")

    idle = paints(2000)
    page.keyboard.press("Digit3")
    changed = paints(200)
    # Native resize events and the emulated animation clock are independent.
    page.evaluate("window.addEventListener('resize', () => window.resized = true, {once:true})")
    page.set_viewport_size({"width": 500, "height": 844})
    page.wait_for_function("window.resized && document.querySelector('#marks').clientWidth > 440", polling=20)
    page.clock.run_for(150)
    overlay = page.locator("#marks")
    assert overlay.evaluate("c => c.width === c.clientWidth * devicePixelRatio")
    page.keyboard.press("Space")
    playing = paints(500)
    page.keyboard.press("KeyP")
    paused = paints(1000)
    page.keyboard.press("Escape")
    resumed = paints(500)
    print(dict(ready=idle, lock=changed, playing=playing, paused=paused, resumed=resumed))
    assert idle <= 1 and 1 <= changed <= 2
    assert playing >= 20 and paused == 0 and resumed >= 20
    browser.close()
