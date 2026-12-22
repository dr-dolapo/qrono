# The landing page: logo, one line, one button, and a stack of app screens that moves on by
# itself (swipe to flip through, press and hold to stay on one). It has its own layout, so it
# doesn't use page(); the other pages keep the shared header and footer.
SCREENS = [
    ("events", "All your programs,\nday by day.", "The Events tab: today's programs with a countdown to each one."),
    ("new-program", "Name it, pick a time,\nstart planning.", "Creating a new program: a name, a date and a start time."),
    ("draft", "Build the agenda\nas fast as you type.", "A draft program: agenda items with their lengths and who is running each one."),
    ("approved", "Everyone knows\ntheir part early.", "An approved program counting down: the event starts in 2 hours."),
    ("your-cue", "Each person gets\ntheir own cue.", "A speaker's view: their keynote starts in about 4 minutes."),
    ("on-now", "You're on.\nSee how long is left.", "The speaker's view while on stage: 22 minutes left."),
    ("slide", "Slide to move\nthe show on.", "The live program, with a slider to start the next item."),
    ("over-time", "Running over?\nSee it instantly.", "The live view turns red: the panel is 3 minutes over time."),
    ("chat", "One group chat,\nbeside the program.", "The team chat during the event."),
]

HOME_TITLE = "Qrono: run your meetings on time"
HOME_DESC = "Plan your program as a team, then keep every speaker, host and crew member on cue when it goes live."

cards = "\n".join(
    f'''      <li class="card" data-i="{i}"><img src="/screens/{name}.webp" width="390" height="844" alt="{alt}" {'fetchpriority="high"' if i == 0 else 'loading="lazy"'} decoding="async" draggable="false"></li>'''
    for i, (name, _, alt) in enumerate(SCREENS)
)
captions = "|".join(c for _, c, _ in SCREENS)
dots = "".join(f'<button class="dot" type="button" aria-label="Screen {i + 1} of {len(SCREENS)}"></button>' for i in range(len(SCREENS)))

html = f'''<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{HOME_TITLE}</title>
<meta name="description" content="{HOME_DESC}">
<meta name="theme-color" content="#f6f3fb">
<meta property="og:title" content="{HOME_TITLE}">
<meta property="og:description" content="{HOME_DESC}">
<meta property="og:type" content="website">
<meta property="og:image" content="https://qrono.co.uk/screens/slide.webp">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" as="image" href="/screens/events.webp" fetchpriority="high">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="/home.css">
</head>
<body class="home">
<a class="skip" href="#main">Skip to content</a>
<header class="bar">
  <a class="mark" href="/" aria-label="Qrono home">{LOGO.replace('width="30" height="30"', 'width="40" height="40"')}<span class="name">Qrono<span class="tag" aria-hidden="true">Run your meetings on time</span></span></a>
  <nav class="bar-links" aria-label="Main"><a class="bar-link" href="/pricing">Pricing</a><a class="pill" href="{APP}/signup">Get started</a></nav>
</header>
<main id="main" class="stage">
  <section class="intro" aria-labelledby="hero">
    <h1 id="hero">Run your meetings on time</h1>
    <p class="caption" aria-live="polite">{SCREENS[0][1]}</p>
  </section>
  <section class="show" aria-roledescription="carousel" aria-label="Qrono app screens">
    <ul class="stack" data-captions="{captions}">
{cards}
    </ul>
    <div class="dots" role="group" aria-label="Choose a screen">{dots}</div>
    <p class="hint">Swipe, or press and hold to pause</p>
  </section>
</main>
<footer class="foot">
  <p>© 2026 Tend Technologies Limited</p>
  <nav aria-label="Legal"><a href="/pricing">Pricing</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/support">Support</a><a href="/delete-account">Delete your account</a></nav>
</footer>
<script src="/stack.js" defer></script>
</body>
</html>
'''
(pathlib.Path("public") / "index.html").write_text(html)
