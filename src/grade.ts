import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/** Final colour grade in display space: filmic contrast curve, gentle split toning, saturation, vignette and fine grain. */
export function gradePass() {
  return new ShaderPass(new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uContrast: { value: 0.62 }, uSat: { value: 1.16 }, uVig: { value: 0.22 }, uGrain: { value: 0.016 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse; uniform float uTime, uContrast, uSat, uVig, uGrain; varying vec2 vUv;
      float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      void main(){
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        c = max(vec3(0.), (c - .035) / .965);
        vec3 s = c * c * (3. - 2. * c);
        c = mix(c, s, uContrast);
        float l = dot(c, vec3(.2126, .7152, .0722));
        c = mix(vec3(l), c, uSat);
        c *= mix(vec3(.965, .99, 1.03), vec3(1.025, 1.0, .965), smoothstep(.12, .75, l));
        vec2 d = vUv - .5; c *= 1. - uVig * smoothstep(.25, .85, dot(d, d) * 2.);
        c += (h(gl_FragCoord.xy + fract(uTime) * 91.) - .5) * uGrain * (1. - l * .6);
        gl_FragColor = vec4(c, 1.);
      }`,
  }));
}
