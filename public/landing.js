// Troxengy landing page — vanilla JS choreography, no framework/build step,
// matching the rest of this project. Entirely self-contained: nothing here
// touches client.js, server.js, or the room/call/whiteboard app at /app.html.
(() => {
  'use strict';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isCoarsePointer = window.matchMedia('(hover: none), (pointer: coarse)').matches;

  document.getElementById('footer-year').textContent = new Date().getFullYear();

  /* ----------------------------------------------------------------
     Scroll progress hairline
  ---------------------------------------------------------------- */
  const progressEl = document.querySelector('#scroll-progress span');
  const nav = document.getElementById('site-nav');
  function onScrollChrome() {
    const doc = document.documentElement;
    const max = doc.scrollHeight - doc.clientHeight;
    const pct = max > 0 ? (doc.scrollTop / max) * 100 : 0;
    if (progressEl) progressEl.style.transform = `scaleX(${pct / 100})`;
    if (nav) nav.classList.toggle('is-scrolled', doc.scrollTop > 8);
  }

  /* ----------------------------------------------------------------
     Parallax atmosphere layers — cheap, rAF-batched transform updates
  ---------------------------------------------------------------- */
  const parallaxEls = Array.from(document.querySelectorAll('[data-speed]'));
  function applyParallax() {
    const y = window.scrollY;
    for (const el of parallaxEls) {
      const speed = parseFloat(el.dataset.speed || '0');
      el.style.transform = `translate3d(0, ${y * speed}px, 0)`;
    }
  }

  let ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      onScrollChrome();
      if (!reduceMotion) applyParallax();
      ticking = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ----------------------------------------------------------------
     Entrance choreography — stagger children of the same parent by
     their DOM order, reveal once when they cross into view.
  ---------------------------------------------------------------- */
  const revealGroups = new Map();
  document.querySelectorAll('[data-reveal]').forEach((el) => {
    const parent = el.parentElement;
    if (!revealGroups.has(parent)) revealGroups.set(parent, []);
    revealGroups.get(parent).push(el);
  });
  revealGroups.forEach((els) => {
    els.forEach((el, i) => { el.style.transitionDelay = `${Math.min(i * 90, 360)}ms`; });
  });

  if (reduceMotion) {
    document.querySelectorAll('[data-reveal]').forEach((el) => el.classList.add('is-in'));
  } else {
    const revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('[data-reveal]').forEach((el) => revealObserver.observe(el));
  }

  /* ----------------------------------------------------------------
     Custom cursor — lerped follower + magnetic ring growth
  ---------------------------------------------------------------- */
  if (!isCoarsePointer) {
    const dot = document.getElementById('cursor-dot');
    const ring = document.getElementById('cursor-ring');
    let mx = window.innerWidth / 2, my = window.innerHeight / 2;
    let rx = mx, ry = my;
    let started = false;
    window.addEventListener('mousemove', (e) => {
      mx = e.clientX; my = e.clientY;
      if (!started) { started = true; document.body.classList.add('cursor-ready'); rx = mx; ry = my; }
    }, { passive: true });

    function tickCursor() {
      dot.style.transform = `translate(${mx}px, ${my}px) translate(-50%, -50%)`;
      rx += (mx - rx) * 0.16;
      ry += (my - ry) * 0.16;
      ring.style.transform = `translate(${rx}px, ${ry}px) translate(-50%, -50%)`;
      requestAnimationFrame(tickCursor);
    }
    requestAnimationFrame(tickCursor);

    document.querySelectorAll('a, button').forEach((el) => {
      el.addEventListener('mouseenter', () => ring.classList.add('is-magnetic'));
      el.addEventListener('mouseleave', () => ring.classList.remove('is-magnetic'));
    });
  }

  /* ----------------------------------------------------------------
     Magnetic hover physics for [data-magnetic] elements
  ---------------------------------------------------------------- */
  if (!isCoarsePointer && !reduceMotion) {
    document.querySelectorAll('[data-magnetic]').forEach((el) => {
      const strength = 0.35;
      let raf = null;
      el.addEventListener('mousemove', (e) => {
        const r = el.getBoundingClientRect();
        const relX = e.clientX - (r.left + r.width / 2);
        const relY = e.clientY - (r.top + r.height / 2);
        if (raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          el.style.transform = `translate(${relX * strength}px, ${relY * strength}px)`;
        });
      });
      el.addEventListener('mouseleave', () => {
        if (raf) cancelAnimationFrame(raf);
        el.style.transform = 'translate(0, 0)';
      });
    });
  }

  /* ----------------------------------------------------------------
     Hero canvas — two peers, one direct encrypted line between them.
     No stock imagery: everything here is drawn procedurally.
  ---------------------------------------------------------------- */
  (function heroCanvas() {
    const canvas = document.getElementById('link-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    // The visual lives in its own in-flow stage between the headline and
    // subhead (see .hero-link-stage) rather than full-bleed behind the
    // hero, so it can never collide with the text above or below it.
    const stage = document.querySelector('.hero-link-stage');
    let w = 0, h = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
    let mouseX = null, mouseY = null;

    function resize() {
      const rect = stage.getBoundingClientRect();
      w = rect.width; h = rect.height;
      canvas.width = w * dpr; canvas.height = h * dpr;
      canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);

    stage.addEventListener('mousemove', (e) => {
      const r = stage.getBoundingClientRect();
      mouseX = e.clientX - r.left; mouseY = e.clientY - r.top;
    });
    stage.addEventListener('mouseleave', () => { mouseX = null; mouseY = null; });

    // Two peer nodes anchored near the left/right edges of the stage,
    // vertically centered within it.
    function nodePositions() {
      const cy = h / 2;
      const spread = Math.min(w * 0.42, 270);
      return {
        a: { x: w / 2 - spread, y: cy },
        b: { x: w / 2 + spread, y: cy },
      };
    }

    let entrance = 0; // 0..1 entrance progress
    const packets = []; // { t, dir: 1|-1, speed }
    let lastSpawn = 0;

    function spawnPacket(time) {
      if (time - lastSpawn < 900) return;
      lastSpawn = time;
      packets.push({ t: 0, dir: Math.random() > 0.5 ? 1 : -1, speed: 0.00042 + Math.random() * 0.00018 });
    }

    function curve(a, b, bulge) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - bulge;
      return { mx, my };
    }

    function pointOnQuad(a, c, b, t) {
      const x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.mx + t * t * b.x;
      const y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.my + t * t * b.y;
      return { x, y };
    }

    let start = null;
    function frame(time) {
      if (start === null) start = time;
      const elapsed = time - start;
      entrance = Math.min(1, elapsed / 1400);
      const ease = 1 - Math.pow(1 - entrance, 3);

      ctx.clearRect(0, 0, w, h);

      const { a, b } = nodePositions();
      const drift = mouseX !== null ? 10 : 0;
      const driftA = mouseX !== null ? { x: (mouseX - a.x) * 0.02, y: (mouseY - a.y) * 0.02 } : { x: 0, y: 0 };
      const driftB = mouseX !== null ? { x: (mouseX - b.x) * 0.02, y: (mouseY - b.y) * 0.02 } : { x: 0, y: 0 };

      const A = { x: a.x + driftA.x * (drift ? 1 : 0), y: a.y + driftA.y * (drift ? 1 : 0) };
      const B = { x: b.x + driftB.x * (drift ? 1 : 0), y: b.y + driftB.y * (drift ? 1 : 0) };

      const bulge = 26 + Math.sin(time * 0.0009) * 6;
      const c = curve(A, B, bulge);

      // entrance slide-in from outside
      const entA = { x: A.x - (1 - ease) * 120, y: A.y };
      const entB = { x: B.x + (1 - ease) * 120, y: B.y };

      // the connecting line, drawn progressively during entrance
      ctx.save();
      ctx.globalAlpha = 0.85;
      const grad = ctx.createLinearGradient(entA.x, entA.y, entB.x, entB.y);
      grad.addColorStop(0, 'rgba(52,224,255,0.9)');
      grad.addColorStop(0.5, 'rgba(124,107,255,0.9)');
      grad.addColorStop(1, 'rgba(233,78,203,0.9)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const steps = 60;
      const drawUntil = ease;
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * drawUntil;
        const p = pointOnQuad(entA, c, entB, t);
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();

      if (ease > 0.94 && !reduceMotion) spawnPacket(time);
      if (ease > 0.94 && reduceMotion && packets.length === 0) {
        packets.push({ t: 0.5, dir: 1, speed: 0 });
        packets.push({ t: 0.5, dir: -1, speed: 0 });
      }

      for (let i = packets.length - 1; i >= 0; i--) {
        const p = packets[i];
        p.t += p.speed * 16.6;
        const tt = p.dir === 1 ? p.t : 1 - p.t;
        if (p.t >= 1) { packets.splice(i, 1); continue; }
        const pos = pointOnQuad(entA, c, entB, tt);
        const fade = Math.sin(Math.min(1, p.t) * Math.PI);
        ctx.beginPath();
        ctx.fillStyle = `rgba(255,255,255,${0.85 * fade})`;
        ctx.arc(pos.x, pos.y, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.fillStyle = `rgba(124,107,255,${0.35 * fade})`;
        ctx.arc(pos.x, pos.y, 7, 0, Math.PI * 2);
        ctx.fill();
      }

      // nodes
      [entA, entB].forEach((p, idx) => {
        const pulse = 1 + Math.sin(time * 0.0025 + idx * Math.PI) * 0.06;
        ctx.beginPath();
        ctx.fillStyle = 'rgba(124,107,255,0.14)';
        ctx.arc(p.x, p.y, 26 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.fillStyle = '#08080d';
        ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = idx === 0 ? '#34e0ff' : '#e94ecb';
        ctx.stroke();
        ctx.beginPath();
        ctx.fillStyle = '#f3f2f6';
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fill();
      });

      if (!reduceMotion || entrance < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  })();

  /* ----------------------------------------------------------------
     Mesh diagram — N nodes fully connected, edges draw in on reveal,
     then a couple of quiet traffic pulses keep it feeling alive.
  ---------------------------------------------------------------- */
  (function meshSvg() {
    const svg = document.getElementById('mesh-svg');
    if (!svg) return;
    const NS = 'http://www.w3.org/2000/svg';
    const size = 440, cx = size / 2, cy = size / 2, r = 150;
    const count = 5;
    const nodes = [];
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
      nodes.push({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle), you: i === 0 });
    }

    const edges = [];
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) edges.push([i, j]);
    }

    edges.forEach(([i, j]) => {
      const line = document.createElementNS(NS, 'line');
      const a = nodes[i], b = nodes[j];
      line.setAttribute('x1', a.x); line.setAttribute('y1', a.y);
      line.setAttribute('x2', b.x); line.setAttribute('y2', b.y);
      line.setAttribute('class', 'mesh-edge');
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      line.style.strokeDasharray = String(len);
      line.style.strokeDashoffset = String(len);
      line.style.transition = 'stroke-dashoffset 1.1s cubic-bezier(0.16,1,0.3,1)';
      svg.appendChild(line);
    });

    nodes.forEach((n, i) => {
      const g = document.createElementNS(NS, 'g');
      g.style.opacity = '0';
      g.style.transform = 'scale(0.4)';
      g.style.transformOrigin = `${n.x}px ${n.y}px`;
      g.style.transition = `opacity 0.5s ease ${i * 70}ms, transform 0.6s cubic-bezier(0.34,1.56,0.64,1) ${i * 70}ms`;

      const circle = document.createElementNS(NS, 'circle');
      circle.setAttribute('cx', n.x); circle.setAttribute('cy', n.y);
      circle.setAttribute('r', n.you ? 12 : 9);
      circle.setAttribute('class', n.you ? 'mesh-node-you' : 'mesh-node-core');
      g.appendChild(circle);

      if (n.you) {
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('x', n.x);
        label.setAttribute('y', n.y - 20);
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('class', 'mesh-label');
        label.textContent = 'YOU';
        g.appendChild(label);
      }
      svg.appendChild(g);
    });

    let played = false;
    function play() {
      if (played) return;
      played = true;
      svg.querySelectorAll('line').forEach((line, idx) => {
        setTimeout(() => { line.style.strokeDashoffset = '0'; }, 120 + idx * 70);
      });
      svg.querySelectorAll('g').forEach((g) => {
        g.style.opacity = '1';
        g.style.transform = 'scale(1)';
      });
    }

    if (reduceMotion) {
      play();
    } else {
      const obs = new IntersectionObserver((entries) => {
        entries.forEach((e) => { if (e.isIntersecting) { play(); obs.disconnect(); } });
      }, { threshold: 0.4 });
      obs.observe(svg);
    }
  })();

  /* ----------------------------------------------------------------
     Modes rail — prev/next controls + progress fill
  ---------------------------------------------------------------- */
  (function modesRail() {
    const rail = document.getElementById('modes-rail');
    const prev = document.getElementById('rail-prev');
    const next = document.getElementById('rail-next');
    const fill = document.getElementById('rail-fill');
    if (!rail || !prev || !next) return;

    function panelWidth() {
      const first = rail.querySelector('.mode-panel');
      if (!first) return 300;
      const style = getComputedStyle(rail);
      return first.getBoundingClientRect().width + parseFloat(style.gap || '22');
    }
    prev.addEventListener('click', () => rail.scrollBy({ left: -panelWidth(), behavior: 'smooth' }));
    next.addEventListener('click', () => rail.scrollBy({ left: panelWidth(), behavior: 'smooth' }));

    function updateFill() {
      const max = rail.scrollWidth - rail.clientWidth;
      const pct = max > 0 ? rail.scrollLeft / max : 0;
      const trackAvailable = 100 - 14; // the fill pill is 14% of the track wide
      if (fill) fill.style.transform = `translateX(${pct * trackAvailable}%)`;
    }
    rail.addEventListener('scroll', updateFill, { passive: true });
    updateFill();
  })();

  /* ----------------------------------------------------------------
     Trust stat count-up on reveal
  ---------------------------------------------------------------- */
  (function countUp() {
    const items = document.querySelectorAll('.trust-num[data-count]');
    if (!items.length) return;
    function animate(el) {
      const target = parseFloat(el.dataset.count);
      if (reduceMotion || !isFinite(target)) { el.textContent = el.dataset.count; return; }
      const dur = 1100;
      const t0 = performance.now();
      function step(now) {
        const p = Math.min(1, (now - t0) / dur);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = String(Math.round(target * eased));
        if (p < 1) requestAnimationFrame(step); else el.textContent = String(target);
      }
      requestAnimationFrame(step);
    }
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) { animate(e.target); obs.unobserve(e.target); }
      });
    }, { threshold: 0.6 });
    items.forEach((el) => obs.observe(el));
  })();
})();
