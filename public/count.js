/* Counts that something was sent or picked up, and nothing about it. The counting itself is done by Tomtally
   (views/parts/counting.html). Until its script is there, and when a blocker stops it, calls wait in a list. */

window.tomtally ??= (...call) => { (window.tomtally.q ??= []).push(call); };

/** Takes only a name, so no details can come along. */
export const count = (name) => window.tomtally(name);
