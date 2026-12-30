/* Counts what happens, never what is sent: no content, kind, name, size or link goes in here. The counting itself is done by
   Tomtally (views/parts/counting.html). Until its script is there, and when a blocker stops it, calls wait in a list. */

window.tomtally ??= (...call) => { (window.tomtally.q ??= []).push(call); };

export const count = (name, details) => window.tomtally(name, details);
