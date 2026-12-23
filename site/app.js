const $ = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const press = (buttons, chosen) => {
  for (const button of buttons) button.setAttribute('aria-pressed', String(button === chosen));
};
// The controls need this file, so without it they are not shown.
for (const part of all('.cases, .faults, .acts, #copy')) part.hidden = false;

const CASES = [
  ['No server has that name.', 'Look for a typing mistake, or a VPN that is off.'],
  [
    'Nothing is listening on that port.',
    'The machine is there. The server is not running, or a firewall blocks it.',
  ],
  ['The certificate has expired.', 'Renew it. If the server is yours, you can connect without checking it.'],
  [
    'The server wants credentials.',
    'Sign in before connecting. It asks for a new token when the old one expires.',
  ],
  ['You are connected.', 'Now read, send, record and test.'],
];
const steps = all('.diagnosis li');
for (const button of all('[data-case]')) {
  button.addEventListener('click', () => {
    const at = Number(button.dataset.case);
    const isGood = at === CASES.length - 1;
    press(all('[data-case]'), button);
    $('.diagnosis').classList.toggle('good', isGood);
    $('#stopped').textContent = isGood ? 'Connected' : `Stopped at step ${at + 1} of 5`;
    [$('#reason').textContent, $('#advice').textContent] = CASES[at];
    for (const [index, step] of steps.entries()) {
      const state = isGood || index < at ? 'Passed' : index === at ? 'Failed' : 'Waiting';
      step.dataset.state = state;
      step.querySelector('b').textContent = state;
    }
  });
}

const ACTS = [
  ['A-7731', 'Gets the message'],
  ['A-0000', 'Gets another order'],
  ['A-7731', 'Gets nothing'],
];
for (const button of all('[data-act]')) {
  button.addEventListener('click', () => {
    const [order, got] = ACTS[Number(button.dataset.act)];
    press(all('[data-act]'), button);
    $('#message').textContent = `{ "type": "order.cancel", "order": "${order}" }`;
    $('#got').textContent = got;
  });
}

/* The line: what is sent goes above, and what comes back goes below. */
const BARS = 160;
/** After this many bars, the same silence and the same cut come again. */
const TURN = 110;
const SAID = {
  drop: 'The line breaks, and your app has to come back.',
  silent: 'It is still connected, but nothing arrives.',
  slow: 'The answers take two seconds more.',
  bad: 'Some messages come cut in half, or with a wrong value.',
  repeat: 'Some messages arrive twice.',
};
const line = $('#line');
const bars = Array.from({ length: BARS }, () => {
  const bar = document.createElement('span');
  bar.append(document.createElement('b'), document.createElement('u'), document.createElement('i'));
  return bar;
});
line.append(...bars);

/** Always the same one for the same number, so the line moves instead of changing. */
function sizeOf(number) {
  const some = Math.abs(Math.sin(number * 12.9898) * 43758.5453) % 1;
  return 18 + some * 52 + (Math.sin(number / 7) + 1) * 13;
}
const mod = (number, by) => ((number % by) + by) % by;

let at = 0;
function draw() {
  const on = new Set(all('[data-fault][aria-pressed="true"]').map((button) => button.dataset.fault));
  for (const [index, bar] of bars.entries()) {
    const number = index + at;
    const place = mod(number, TURN);
    const isCut = on.has('drop') && place >= 74 && place < 84;
    const isQuiet = isCut || (on.has('silent') && place >= 50 && place < 74);
    const isBad = on.has('bad') && mod(number, 13) === 6;
    const isAgain = on.has('repeat') && mod(number, 8) === 5;
    // A reply that is late leaves a hole after what was sent.
    const isLate = on.has('slow') && mod(number, 9) < 4;
    const isSent = mod(number, 9) === 0 || (on.has('drop') && place === 84);
    const [sent, , received] = bar.children;
    sent.style.height = isSent && !isQuiet ? `${34 + (sizeOf(number) % 40)}%` : '0';
    received.style.height =
      isQuiet || isLate ? '0' : `${sizeOf(isAgain ? number - 1 : number) / (isBad ? 2 : 1)}%`;
    bar.className = [isCut && 'cut', isBad && 'bad', isAgain && 'again'].filter(Boolean).join(' ');
  }
}

const still = matchMedia('(prefers-reduced-motion: reduce)');
const pause = $('#pause');
let isPaused = false;
let isSeen = false;
let timer;
function move() {
  clearInterval(timer);
  // With reduced motion nothing moves by itself, so there is nothing to pause.
  pause.hidden = still.matches;
  pause.textContent = isPaused ? 'Play' : 'Pause';
  if (isPaused || !isSeen || still.matches) return;
  timer = setInterval(() => {
    at++;
    draw();
  }, 260);
}
pause.addEventListener('click', () => {
  isPaused = !isPaused;
  move();
});
still.addEventListener('change', move);
new IntersectionObserver(([entry]) => {
  isSeen = entry.isIntersecting;
  move();
}).observe(line);
for (const button of all('[data-fault]')) {
  button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
    const on = all('[data-fault][aria-pressed="true"]').map((one) => SAID[one.dataset.fault]);
    $('#said').textContent = on.join(' ') || 'A good day: everything arrives, once and in time.';
    draw();
  });
}
draw();

$('#copy').addEventListener('click', async () => {
  const button = $('#copy');
  try {
    await navigator.clipboard.writeText($('#commands').textContent);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Could not copy';
  }
  setTimeout(() => {
    button.textContent = 'Copy';
  }, 2_000);
});
