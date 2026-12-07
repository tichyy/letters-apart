// Just enough of Phaser for the modules tests load: no canvas, no DOM.
const Phaser = {
  Scene: class {},
  GameObjects: { Extern: class {} },
  Math: {
    Clamp: (value, min, max) => Math.max(min, Math.min(max, value)),
    Linear: (from, to, t) => from + (to - from) * t,
  },
};
export default Phaser;
