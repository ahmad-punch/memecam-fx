// The tracking library (MediaPipe) prints its routine start-up notes as
// console warnings and errors, e.g. "W1216 ... OpenGL error checking is
// disabled" or "INFO: Created TensorFlow Lite XNNPACK delegate for CPU".
// Chrome lists those under Errors on the extension card, which looks like
// something broke. Drop just those notes; real errors still come through.
// Imported first by engine.js, so it is in place before the library loads.
const NOTE = /^(?:[IW]\d{4} \d\d:\d\d:\d\d|INFO: |Graph (?:successfully started|finished closing))/;
for (const level of ['log', 'info', 'warn', 'error']) {
  const orig = console[level].bind(console);
  console[level] = (...args) => {
    if (typeof args[0] === 'string' && NOTE.test(args[0])) return;
    orig(...args);
  };
}
