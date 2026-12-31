import * as T from "three/webgpu";
import type { Lamp } from "../kit/place.ts";
import { streetLights } from "./lamps.ts";
import {
  attribute,
  cameraPosition,
  dot,
  float,
  int,
  mix,
  normalize,
  normalWorld,
  positionWorld,
  positionWorldDirection,
  reflect,
  select,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec3,
  vec4,
} from "three/tsl";

// These materials have no reference to an application's palette or layer enum.
// The -1 sentinel in the shader keeps untextured surfaces independent of layer zero.
type N = any;
export function materials(scene: T.Scene, image: T.DataArrayTexture, outside: boolean, lights: Lamp[] = []) {
  const lamps = streetLights(scene, lights);
  image.wrapS = image.wrapT = T.RepeatWrapping;
  image.minFilter = T.LinearMipmapLinearFilter;
  image.magFilter = T.LinearFilter;
  image.anisotropy = 4;
  image.generateMipmaps = true;
  image.needsUpdate = true;

  const night: N = uniform(0),
    haze: N = uniform(new T.Color()),
    zenith: N = uniform(new T.Color());
  const sunVector: N = uniform(new T.Vector3()),
    disc: N = uniform(new T.Color());
  const sky = (direction: N) => {
    const x: N = normalize(direction),
      light: N = dot(x, sunVector).max(0);
    const dome: N = mix(haze, zenith, x.y.max(0).pow(0.46));
    const glow = light
      .pow(9)
      .mul(0.14)
      .add(light.pow(230).mul(0.5))
      .add(smoothstep(0.9999, 0.99999, light).mul(14));
    return dome.add(disc.mul(glow));
  };
  (scene as any).backgroundNode = vec4(sky(positionWorldDirection), 1);
  const fog = new T.Fog(0xcbcdd0, outside ? 115 : 48, outside ? 360 : 242);
  scene.fog = fog;
  const fill = new T.HemisphereLight(),
    key = new T.DirectionalLight();
  const reach = outside ? 92 : 56;
  Object.assign(key.shadow.camera, { near: 1, far: 540, left: -reach, right: reach, bottom: -reach, top: reach });
  key.shadow.camera.updateProjectionMatrix();
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.00019;
  key.shadow.normalBias = 0.025;
  key.shadow.radius = 2.3;
  scene.add(key, key.target, fill);
  const surface = new T.MeshStandardNodeMaterial();
  surface.side = T.DoubleSide;
  surface.shadowSide = T.DoubleSide;
  const tint: N = attribute("surf", "vec4"),
    paint: N = attribute("paint", "vec4");
  const layer: N = varying(tint.a.mul(255).round(), "surfaceLayer");
  layer.setInterpolation?.("flat", "either");
  const direct = paint.a.greaterThan(0.999);
  const texel: N = (texture(image, (uv() as N).mul(select(direct, 1, 32))) as N).depth(int(layer.sub(1).max(0)));
  const custom: N = attribute("instanceTint", "vec3");
  const tinted = paint.y.greaterThan(0.5);
  const diffuse: N = tint.rgb.pow(2.2).mul(select(tinted, custom, vec3(1)));
  const detail: N = select(layer.greaterThan(0.5), texel.rgb.pow(2.2).mul(paint.a.mul(255 / 64)), vec3(1));
  const color: N = select(direct.and(layer.greaterThan(0.5)), texel.rgb.pow(2.2), diffuse.mul(detail));
  surface.colorNode = color;
  surface.roughnessNode = paint.x.clamp(0.1, 1);
  surface.metalnessNode = paint.y
    .mul(255)
    .sub(select(tinted, 128, 0))
    .div(127)
    .clamp(0, 1);
  const incident: N = normalize(positionWorld.sub(cameraPosition)),
    direction: N = reflect(incident, normalWorld);
  const edge: N = float(1).sub(dot(normalWorld, incident).abs().min(1)).pow(4);
  const mirror: N = sky(direction).mul(paint.x.oneMinus().pow(5)).mul(edge.mul(0.34).add(0.035));
  surface.emissiveNode = color.mul(paint.z).mul(night.mul(4.8).add(0.42)).add(mirror);

  const target = new T.Vector3(),
    stride = (2 * reach) / 2048;
  const sun = new T.Vector3();
  function light(hour: number) {
    const arc = ((hour - 6) * Math.PI) / 12,
      alt = Math.sin(arc);
    const day = T.MathUtils.smoothstep(alt, -0.14, 0.19);
    const amber = Math.exp(-(((alt - 0.08) / 0.235) ** 2));
    const shade = 1 - day;
    night.value = shade;
    sun.set(-Math.cos(arc), Math.max(0.08, alt) * 0.78, 0.26).normalize();
    sunVector.value.copy(sun);
    key.color.setRGB(1, 0.88 - 0.44 * amber, 0.71 - 0.53 * amber);
    key.intensity = 3.6 * Math.max(0, T.MathUtils.smoothstep(alt, -0.02, 0.33));
    fill.color.setRGB(0.53 + 0.28 * amber, 0.71 - 0.11 * amber, 1);
    fill.groundColor.setRGB(0.64, 0.54, 0.48);
    fill.intensity = 0.58 + 1.25 * day;
    haze.value
      .setRGB(0.018, 0.032, 0.068)
      .lerp(new T.Color(0.76 + 1.4 * amber, 1.12 - 0.36 * amber, 1.66 - 1.24 * amber), day);
    zenith.value.setRGB(0.001, 0.0025, 0.015).lerp(new T.Color(0.052, 0.23, 0.66), day);
    disc.value.copy(key.color).multiplyScalar(day);
    fog.color.copy(haze.value);
  }
  function track(eye: T.Vector3) {
    lamps.update(eye, night.value);
    target.copy(eye).divideScalar(stride).round().multiplyScalar(stride);
    key.target.position.copy(target);
    key.position.copy(target).addScaledVector(sun, 250);
  }
  function dispose() {
    lamps.dispose();
    key.dispose();
    fill.dispose();
    image.dispose();
    surface.dispose();
  }
  return { surface, light, track, dispose };
}
