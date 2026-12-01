import asyncio, sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for theme,size,name in [("light","m","a"),("dark","xl","c")]:
            ctx = await b.new_context(viewport={"width":375,"height":800}, device_scale_factor=2)
            pg = await ctx.new_page()
            errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
            await pg.add_init_script(f"localStorage.setItem('tk-theme','{theme}');localStorage.setItem('tk-size','{size}')")
            await pg.goto("http://localhost:8765/"); await pg.wait_for_timeout(700)
            await pg.locator("header").screenshot(path=f"/tmp/e-{name}-head.png")
            await pg.locator(".day").first.screenshot(path=f"/tmp/e-{name}-day.png")
            await pg.locator("#week-wrap").screenshot(path=f"/tmp/e-{name}-week.png")
            await pg.click(".seg button[data-mode=temp]"); await pg.wait_for_timeout(300)
            await pg.locator("#fan").screenshot(path=f"/tmp/e-{name}-fan.png")
            await pg.click(".seg button[data-mode=rain]"); await pg.wait_for_timeout(300)
            await pg.locator("#hour-wrap").screenshot(path=f"/tmp/e-{name}-hours.png")
            print(name, errs, await pg.evaluate("document.documentElement.scrollWidth"))
            await ctx.close()
        await b.close()
asyncio.run(main())
