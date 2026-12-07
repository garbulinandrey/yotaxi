(() => {
    'use strict';

    if (document.currentScript?.dataset.winterEnabled === 'false') return;

    const navbar = document.querySelector('.navbar.fixed-top');
    const menu = navbar?.querySelector('.navbar-toggler');
    if (!menu) return;

    const root = document.documentElement;
    const preferenceKey = 'yotaxi.winter.disabled-season';
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const palette = ['gold', 'green', 'white', 'amber', 'gold', 'red', 'white'];
    const lampAngles = [-12, 6, -4, 12, -7, 4];
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = (name) => document.createElementNS(svgNS, name);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'winter-toggle';
    toggle.hidden = true;
    toggle.setAttribute('aria-label', 'Новогоднее оформление');
    const icon = svg('svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const snowflake = svg('path');
    snowflake.setAttribute('d', 'M12 2v20M3.34 7l17.32 10m0-10L3.34 17M9 4l3 3 3-3M9 20l3-3 3 3M3.6 10.6l4.1-1.1-1.1-4.1m13.8 8-4.1 1.1 1.1 4.1m3-8-4.1-1.1 1.1-4.1m-13.8 8 4.1 1.1-1.1 4.1');
    icon.append(snowflake);
    toggle.append(icon);
    menu.before(toggle);

    const garland = document.createElement('div');
    garland.className = 'winter-garland';
    garland.setAttribute('aria-hidden', 'true');
    const wire = svg('svg');
    const curve = svg('path');
    const curveHighlight = svg('path');
    curveHighlight.setAttribute('class', 'winter-wire-highlight');
    wire.append(curve, curveHighlight);
    garland.append(wire);
    navbar.prepend(garland);

    const canvas = document.createElement('canvas');
    canvas.className = 'winter-snow';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.append(canvas);
    const context = canvas.getContext('2d');

    let disabledSeason;
    try {
        disabledSeason = localStorage.getItem(preferenceKey);
    } catch {
        // Keep the current page usable when storage is unavailable.
    }

    let enabled = false;
    let frame = 0;
    let previousTime = 0;
    let garlandWidth = 0;
    let sceneWidth = 0;
    let sceneHeight = 0;
    let particles = [];
    let midnightTimer;

    function currentSeason(date) {
        if (date.getMonth() === 11) return String(date.getFullYear());
        if (date.getMonth() === 0 && date.getDate() <= 14) return String(date.getFullYear() - 1);
        return null;
    }

    function layoutGarland() {
        const width = garland.clientWidth;
        if (!width || width === garlandWidth) return;
        garlandWidth = width;

        const compact = width < 600;
        const swags = Math.max(2, Math.round(width / 235));
        const span = width / swags;
        const pitch = compact ? 34 : 45;
        const sag = compact ? 6 : 9;
        const anchor = 3;
        let cablePath = `M 0 ${anchor}`;
        const clips = [];
        for (let index = 0; index < swags; index++) {
            cablePath += ` q ${span / 2} ${2 * sag} ${span} 0`;
            const clip = svg('circle');
            clip.setAttribute('cx', index * span);
            clip.setAttribute('cy', anchor);
            clip.setAttribute('r', 1.6);
            clips.push(clip);
        }
        wire.setAttribute('viewBox', `0 0 ${width} 34`);
        curve.setAttribute('d', cablePath);
        curveHighlight.setAttribute('d', cablePath);
        wire.replaceChildren(curve, curveHighlight, ...clips);

        const lamps = [];
        const count = Math.round(width / pitch);
        for (let index = 0; index < count; index++) {
            const angle = lampAngles[index % lampAngles.length];
            const x = (index + 0.5) * width / count + angle / 3;
            const position = (x % span) / span;
            const bulb = document.createElement('span');
            bulb.className = 'winter-bulb';
            bulb.dataset.tone = palette[index % palette.length];
            bulb.style.left = `${x}px`;
            bulb.style.top = `${anchor + 4 * sag * position * (1 - position)}px`;
            bulb.style.setProperty('--winter-angle', `${angle}deg`);
            bulb.style.setProperty('--winter-delay', `${-(index * 1.7 % 12)}s`);
            const glass = document.createElement('span');
            glass.className = 'winter-glass';
            bulb.append(glass);
            lamps.push(bulb);
        }
        garland.replaceChildren(wire, ...lamps);
    }

    function resizeSnow() {
        if (!context) return;
        sceneWidth = window.innerWidth;
        sceneHeight = window.innerHeight;
        const density = Math.min(1.5, window.devicePixelRatio || 1);
        canvas.width = Math.round(sceneWidth * density);
        canvas.height = Math.round(sceneHeight * density);
        context.setTransform(density, 0, 0, density, 0, 0);
        const count = Math.min(65, Math.max(22, Math.round(sceneWidth / 23)));
        particles = Array.from({ length: count }, () => {
            const depth = Math.random();
            return {
                x: Math.random() * sceneWidth,
                y: Math.random() * sceneHeight,
                radius: 0.55 + depth * 1.55,
                speed: 10 + depth * 21,
                opacity: 0.2 + depth * 0.4,
                phase: Math.random() * Math.PI * 2,
            };
        });
    }

    function drawSnow(time) {
        frame = requestAnimationFrame(drawSnow);
        const elapsed = time - previousTime;
        if (elapsed < 1000 / 30) return;
        const seconds = Math.min(elapsed, 80) / 1000;
        previousTime = time;
        context.clearRect(0, 0, sceneWidth, sceneHeight);
        context.fillStyle = '#e1edff';
        for (const flake of particles) {
            flake.phase += seconds * 0.7;
            flake.x += Math.sin(flake.phase) * seconds * 8;
            flake.y += flake.speed * seconds;
            if (flake.y > sceneHeight + 3) {
                flake.y = -3;
                flake.x = Math.random() * sceneWidth;
            } else if (flake.x < -3 || flake.x > sceneWidth + 3) {
                flake.x = flake.x < 0 ? sceneWidth + 3 : -3;
            }
            context.globalAlpha = flake.opacity;
            context.beginPath();
            context.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
            context.fill();
        }
    }

    function syncAnimation() {
        const animate = enabled && !document.hidden && !motion.matches && context;
        root.classList.toggle('winter-paused', !animate);
        canvas.hidden = !animate;

        if (animate && !frame) {
            resizeSnow();
            previousTime = performance.now();
            frame = requestAnimationFrame(drawSnow);
        } else if (!animate && frame) {
            cancelAnimationFrame(frame);
            frame = 0;
        }
    }

    function refresh() {
        const now = new Date();
        const season = currentSeason(now);
        enabled = Boolean(season && disabledSeason !== season);
        root.classList.toggle('winter-active', enabled);
        toggle.hidden = !season;
        toggle.setAttribute('aria-pressed', String(enabled));
        toggle.title = enabled ? 'Выключить новогоднее оформление' : 'Включить новогоднее оформление';
        if (enabled) layoutGarland();
        syncAnimation();

        clearTimeout(midnightTimer);
        const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        midnightTimer = setTimeout(refresh, midnight - now + 100);
    }

    toggle.addEventListener('click', () => {
        disabledSeason = enabled ? currentSeason(new Date()) : null;
        try {
            if (disabledSeason) localStorage.setItem(preferenceKey, disabledSeason);
            else localStorage.removeItem(preferenceKey);
        } catch {
            // The in-memory preference still applies.
        }
        refresh();
    });
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('storage', (event) => {
        if (event.key === preferenceKey || event.key === null) {
            disabledSeason = event.newValue;
            refresh();
        }
    });
    window.addEventListener('resize', () => {
        if (enabled) layoutGarland();
        if (frame) resizeSnow();
    }, { passive: true });
    motion.addEventListener('change', syncAnimation);
    refresh();
})();
