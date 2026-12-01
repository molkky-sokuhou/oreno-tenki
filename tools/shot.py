import sys, asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        out=[]
        for theme,size,mode,name in [("light","m","rain","a"),("dark","m","temp","b"),("light","xl","wind","c")]:
            ctx = await b.new_context(viewport={"width":375,"height":800}, device_scale_factor=2)
            pg = await ctx.new_page()
            errs=[]
            pg.on("console", lambda m: errs.append(m.text) if m.type in ("error","warning") else None)
            pg.on("pageerror", lambda e: errs.append(str(e)))
            await pg.add_init_script(f"localStorage.setItem('tk-theme','{theme}');localStorage.setItem('tk-size','{size}')")
            await pg.goto("http://localhost:8765/")
            await pg.wait_for_timeout(800)
            await pg.click(f".seg button[data-mode={mode}]")
            await pg.wait_for_timeout(300)
            sw = await pg.evaluate("document.documentElement.scrollWidth")
            await pg.screenshot(path=f"/tmp/shot-{name}.png", full_page=True)
            print(name, "scrollWidth", sw, "errors", errs)
            await ctx.close()
        await b.close()
asyncio.run(main())
