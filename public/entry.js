/* ==========================================================================
   entry.js — decorative interactivity for #home-screen, #create-screen and
   #join-screen ONLY (the three screens before you're actually in a room).

   This file never touches app state, routing, room creation/joining, or
   any function/variable defined in client.js. It only reads the DOM
   (checking each screen's own "hidden" class) and manages purely cosmetic
   canvas/CSS-variable/class toggles on the decorative elements added in
   app.html (.entry-atmosphere, .entry-buddy, etc). Each screen gets its
   own independent instance via initEntryScreen() below, so a bug in one
   can never affect another, and all three enhancements are additive only.
   ========================================================================== */

(() => {
  'use strict';

  const reduceMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fineHoverMq = window.matchMedia('(hover: hover) and (pointer: fine)');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  /**
   * Wires up the atmosphere canvas, floating mascots, rotating speech
   * bubbles, and button-hover reactions for a single screen. Everything
   * is scoped to elements inside that screen only.
   *
   * @param {string} screenId - element id of the .screen container
   * @param {Array<{btnId: string, buddySelector: string, message: string}>} reactions
   */
  function initEntryScreen(screenId, reactions) {
    const screenEl = document.getElementById(screenId);
    if (!screenEl) return;

    const isActive = () => !screenEl.classList.contains('hidden');
    const buddies = Array.from(screenEl.querySelectorAll('.entry-buddy'));
    const canvas = screenEl.querySelector('.entry-particles-canvas');

    /* ---- particle constellation canvas ---- */
    let ctx = null;
    let particles = [];
    let canvasW = 0, canvasH = 0;
    let rafId = null;

    function sizeCanvas() {
      if (!canvas) return;
      const rect = screenEl.getBoundingClientRect();
      canvasW = Math.max(1, rect.width);
      canvasH = Math.max(1, rect.height);
      canvas.width = Math.round(canvasW * dpr);
      canvas.height = Math.round(canvasH * dpr);
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function initParticles() {
      ctx = canvas.getContext('2d');
      sizeCanvas();
      const count = canvasW < 560 ? 12 : 22;
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * canvasW,
        y: Math.random() * canvasH,
        vx: (Math.random() - 0.5) * 0.14,
        vy: (Math.random() - 0.5) * 0.14,
        r: 1 + Math.random() * 1.3,
      }));
    }

    function drawParticles(advance) {
      if (!ctx) return;
      ctx.clearRect(0, 0, canvasW, canvasH);
      const linkDist = 128;
      if (advance) {
        for (const p of particles) {
          p.x += p.vx; p.y += p.vy;
          if (p.x < -10) p.x = canvasW + 10; else if (p.x > canvasW + 10) p.x = -10;
          if (p.y < -10) p.y = canvasH + 10; else if (p.y > canvasH + 10) p.y = -10;
        }
      }
      for (let i = 0; i < particles.length; i++) {
        for (let j = i + 1; j < particles.length; j++) {
          const a = particles[i], b = particles[j];
          const dx = a.x - b.x, dy = a.y - b.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < linkDist) {
            ctx.strokeStyle = `rgba(124,107,255,${(0.16 * (1 - dist / linkDist)).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
      ctx.fillStyle = 'rgba(52,224,255,0.6)';
      for (const p of particles) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function loop() {
      if (!isActive()) { rafId = null; return; }
      drawParticles(true);
      rafId = requestAnimationFrame(loop);
    }

    function startParticles() {
      if (!canvas || rafId) return;
      if (!ctx) initParticles();
      if (reduceMotionMq.matches) { drawParticles(false); return; }
      loop();
    }

    function stopParticles() {
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    }

    /* ---- subtle cursor parallax on the mascots ---- */
    let targetX = 0, targetY = 0, curX = 0, curY = 0, parallaxRaf = null;

    function onMouseMove(e) {
      const rect = screenEl.getBoundingClientRect();
      targetX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      targetY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      if (!parallaxRaf) parallaxRaf = requestAnimationFrame(tickParallax);
    }

    function tickParallax() {
      parallaxRaf = null;
      curX += (targetX - curX) * 0.08;
      curY += (targetY - curY) * 0.08;
      screenEl.style.setProperty('--e-px', (curX * 6).toFixed(2) + 'px');
      screenEl.style.setProperty('--e-py', (curY * 6).toFixed(2) + 'px');
      if (Math.abs(targetX - curX) > 0.002 || Math.abs(targetY - curY) > 0.002) {
        parallaxRaf = requestAnimationFrame(tickParallax);
      }
    }

    function resetParallax() {
      targetX = targetY = curX = curY = 0;
      screenEl.style.setProperty('--e-px', '0px');
      screenEl.style.setProperty('--e-py', '0px');
    }

    /* ---- rotating speech bubbles, one buddy at a time ---- */
    const ROTATE_MS = 4800;
    let rotateTimer = null;
    let rotateIndex = -1;
    let paused = false;

    function clearTalking() {
      buddies.forEach((b) => b.classList.remove('is-talking'));
    }

    function showNext() {
      if (paused || !isActive() || buddies.length === 0) return;
      clearTalking();
      rotateIndex = (rotateIndex + 1) % buddies.length;
      buddies[rotateIndex].classList.add('is-talking');
    }

    function startRotation() {
      if (rotateTimer) return;
      showNext();
      rotateTimer = setInterval(showNext, ROTATE_MS);
    }

    function stopRotation() {
      if (rotateTimer) { clearInterval(rotateTimer); rotateTimer = null; }
    }

    function reactAndSpeak(buddyEl, message) {
      if (!buddyEl) return;
      paused = true;
      clearTalking();
      buddies.forEach((b) => b.classList.remove('is-reacting'));
      const bubble = buddyEl.querySelector('.buddy-bubble');
      const original = bubble ? bubble.innerHTML : null;
      if (bubble && message) bubble.innerHTML = message;
      buddyEl.classList.add('is-reacting', 'is-talking');
      buddyEl.dataset.origBubble = original || '';
    }

    function unreact(buddyEl) {
      if (!buddyEl) return;
      buddyEl.classList.remove('is-reacting');
      const bubble = buddyEl.querySelector('.buddy-bubble');
      if (bubble && buddyEl.dataset.origBubble) bubble.innerHTML = buddyEl.dataset.origBubble;
      paused = false;
      showNext();
      if (!rotateTimer) startRotation();
    }

    function wireButtonReactions() {
      (reactions || []).forEach(({ btnId, buddySelector, message }) => {
        const btn = document.getElementById(btnId);
        const buddy = screenEl.querySelector(buddySelector);
        if (!btn || !buddy) return;
        btn.addEventListener('mouseenter', () => reactAndSpeak(buddy, message));
        btn.addEventListener('mouseleave', () => unreact(buddy));
        btn.addEventListener('focus', () => reactAndSpeak(buddy, message));
        btn.addEventListener('blur', () => unreact(buddy));
      });
    }

    /* ---- lifecycle: only run while this screen is the visible one ---- */
    function start() {
      sizeCanvas();
      startParticles();
      startRotation();
      if (fineHoverMq.matches && !reduceMotionMq.matches) {
        window.addEventListener('mousemove', onMouseMove, { passive: true });
      }
    }

    function stop() {
      stopParticles();
      stopRotation();
      clearTalking();
      resetParallax();
      window.removeEventListener('mousemove', onMouseMove);
    }

    const observer = new MutationObserver(() => {
      if (isActive()) start(); else stop();
    });
    observer.observe(screenEl, { attributes: true, attributeFilter: ['class'] });

    window.addEventListener('resize', () => { if (isActive()) sizeCanvas(); }, { passive: true });

    wireButtonReactions();
    if (isActive()) start();
  }

  initEntryScreen('home-screen', [
    { btnId: 'show-create-btn', buddySelector: '.buddy-tl', message: 'Let’s go! →' },
    { btnId: 'show-join-btn', buddySelector: '.buddy-r', message: 'I’ve got you.' },
  ]);

  initEntryScreen('create-screen', [
    { btnId: 'create-submit-btn', buddySelector: '.buddy-br', message: 'Let’s make it real →' },
  ]);

  initEntryScreen('join-screen', [
    { btnId: 'join-submit-btn', buddySelector: '.buddy-br', message: 'See you in there →' },
  ]);
})();
