// The landing page's stack of app screens. It moves on by itself every few seconds.
// Swipe (or drag) left and right to flip through; press and hold to stay on one screen
// (hovering does the same on desktop). Arrow keys and the dots work too.
// With reduced motion on, it never moves by itself.
(function () {
  var stack = document.querySelector(".stack");
  if (!stack) return;
  var cards = [].slice.call(stack.querySelectorAll(".card"));
  var dots = [].slice.call(document.querySelectorAll(".dot"));
  var caption = document.querySelector(".caption");
  var captions = (stack.getAttribute("data-captions") || "").split("|");
  var root = document.body;
  var n = cards.length;
  var DWELL = 4200;
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var i = 0;
  var timer = null;
  var held = false;
  var hovering = false;

  root.style.setProperty("--dwell", DWELL + "ms");
  if (reduce) root.classList.add("still");
  stack.tabIndex = 0;
  stack.setAttribute("aria-label", "App screens. Use the left and right arrow keys to move through them.");

  function render() {
    cards.forEach(function (c, k) {
      var pos = (k - i + n) % n;
      if (pos === n - 1) pos = -1; // the one just passed flies off to the left
      c.setAttribute("data-pos", pos <= 2 ? String(pos) : "far");
      c.setAttribute("aria-hidden", pos === 0 ? "false" : "true");
    });
    dots.forEach(function (d, k) {
      d.setAttribute("aria-current", k === i ? "true" : "false");
    });
    restartFill();
    if (caption && captions[i]) {
      if (reduce) {
        caption.textContent = captions[i];
      } else {
        caption.classList.add("swap");
        setTimeout(function () {
          caption.textContent = captions[i];
          caption.classList.remove("swap");
        }, 180);
      }
    }
  }

  // The current dot fills up over the dwell time; start it again whenever the timer restarts.
  function restartFill() {
    var d = dots[i];
    if (!d) return;
    d.setAttribute("aria-current", "false");
    void d.offsetWidth;
    d.setAttribute("aria-current", "true");
  }

  function go(to) {
    i = (to + n) % n;
    render();
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (reduce || held || hovering || document.hidden) return;
    timer = setTimeout(function () { go(i + 1); }, DWELL);
  }

  function pause(on) {
    root.classList.toggle("paused", on);
    if (on) clearTimeout(timer);
    else {
      restartFill();
      schedule();
    }
  }

  // ── Swipe / drag, and press-and-hold ──
  var startX = 0, startY = 0, dx = 0, dragging = false, pointer = null, holdTimer = null;
  stack.addEventListener("pointerdown", function (e) {
    if (e.button !== undefined && e.button !== 0) return;
    pointer = e.pointerId;
    startX = e.clientX; startY = e.clientY; dx = 0; dragging = false;
    holdTimer = setTimeout(function () {
      held = true;
      root.classList.add("held");
      clearTimeout(timer);
    }, 220);
  });
  stack.addEventListener("pointermove", function (e) {
    if (e.pointerId !== pointer) return;
    var mx = e.clientX - startX, my = e.clientY - startY;
    if (!dragging) {
      if (Math.abs(mx) < 8 || Math.abs(mx) < Math.abs(my)) return;
      dragging = true;
      clearTimeout(holdTimer);
      clearTimeout(timer);
      try { stack.setPointerCapture(pointer); } catch (err) {}
    }
    dx = mx;
    var front = cards[i];
    front.classList.add("dragging");
    front.style.transform = "translateX(" + dx + "px) rotate(" + dx / 22 + "deg)";
  });
  function end(e) {
    if (e.pointerId !== pointer) return;
    pointer = null;
    clearTimeout(holdTimer);
    var front = cards[i];
    front.classList.remove("dragging");
    front.style.transform = "";
    var wasHeld = held;
    if (held) {
      held = false;
      root.classList.remove("held");
    }
    if (dragging && Math.abs(dx) > 50) go(dx < 0 ? i + 1 : i - 1);
    else {
      if (wasHeld && !hovering) restartFill();
      schedule();
    }
    dragging = false;
  }
  stack.addEventListener("pointerup", end);
  stack.addEventListener("pointercancel", end);
  stack.addEventListener("contextmenu", function (e) { e.preventDefault(); }); // long-press menu on phones

  // Hover pauses on desktop, so people can read.
  stack.addEventListener("mouseenter", function () { hovering = true; pause(true); });
  stack.addEventListener("mouseleave", function () { hovering = false; pause(false); });

  stack.addEventListener("keydown", function (e) {
    if (e.key === "ArrowRight") { e.preventDefault(); go(i + 1); }
    if (e.key === "ArrowLeft") { e.preventDefault(); go(i - 1); }
  });
  dots.forEach(function (d, k) { d.addEventListener("click", function () { go(k); }); });
  document.addEventListener("visibilitychange", function () { pause(document.hidden); });

  render();
  schedule();
})();
