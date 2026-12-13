// Vehicle marker shapes, drawn once onto canvases and registered as SDF images so MapLibre can tint them
// per vehicle (line colour / delay colour). Trains are a large arrowhead, buses a circle with a small pointer;
// each also has a plain version used until the vehicle's direction is known.
const SIZE = 48;

const SHAPES = {
  "veh-train-arrow": (c) => {
    c.moveTo(24, 3);
    c.lineTo(41, 42);
    c.lineTo(24, 33);
    c.lineTo(7, 42);
  },
  "veh-bus-arrow": (c) => {
    c.moveTo(24, 3);
    c.lineTo(33, 19);
    c.lineTo(15, 19);
    c.closePath();
    c.moveTo(38, 31);
    c.arc(25, 31, 13, 0, Math.PI * 2);
  },
  "veh-train-dot": (c) => {
    c.roundRect(9, 9, 30, 30, 7);
  },
  "veh-bus-dot": (c) => {
    c.moveTo(37, 24);
    c.arc(24, 24, 13, 0, Math.PI * 2);
  },
};

export function vehicleIconName(isRail, heading) {
  return `veh-${isRail ? "train" : "bus"}-${heading == null ? "dot" : "arrow"}`;
}

export function registerVehicleIcons(map) {
  for (const [name, draw] of Object.entries(SHAPES)) {
    if (map.hasImage(name)) continue;
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    draw(ctx);
    ctx.closePath();
    ctx.fill();
    map.addImage(name, ctx.getImageData(0, 0, SIZE, SIZE), { sdf: true, pixelRatio: 2 });
  }
}
