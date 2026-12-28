import * as CANNON from 'cannon-es';
import * as THREE from 'three';

export const GROUP = { STATIC: 1, PLAYER: 2, ITEM: 4, RAGDOLL: 8, BOSS: 16 };
export const ALL = 0xffff;

export class Physics {
  world: CANNON.World;
  defaultMat = new CANNON.Material('default');
  playerMat = new CANNON.Material('player');
  bouncyMat = new CANNON.Material('bouncy');
  slipperyMat = new CANNON.Material('slippery');

  constructor() {
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = true;
    (this.world.solver as CANNON.GSSolver).iterations = 12;
    this.world.defaultContactMaterial.friction = 0.45;
    this.world.defaultContactMaterial.restitution = 0.15;
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.playerMat, this.defaultMat, { friction: 0, restitution: 0 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.playerMat, this.bouncyMat, { friction: 0, restitution: 0.6 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.bouncyMat, this.defaultMat, { friction: 0.4, restitution: 0.75 }));
    this.world.addContactMaterial(new CANNON.ContactMaterial(this.slipperyMat, this.defaultMat, { friction: 0.05, restitution: 0.1 }));
  }

  staticBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rotY = 0) {
    const b = new CANNON.Body({ mass: 0, material: this.defaultMat, collisionFilterGroup: GROUP.STATIC, collisionFilterMask: ALL });
    b.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
    b.position.set(cx, cy, cz);
    if (rotY) b.quaternion.setFromEuler(0, rotY, 0);
    this.world.addBody(b);
    return b;
  }

  /** Static box collider matching an axis-aligned (optionally Y-rotated) THREE box defined by center and size */
  boxFrom(center: THREE.Vector3, size: THREE.Vector3, rotY = 0) {
    return this.staticBox(center.x, center.y, center.z, size.x / 2, size.y / 2, size.z / 2, rotY);
  }

  /** Hollow container made of walls (for bins and baskets) */
  hollowCylinder(cx: number, cz: number, radius: number, height: number, segments = 10, wall = 0.03) {
    const b = new CANNON.Body({ mass: 0, material: this.defaultMat, collisionFilterGroup: GROUP.STATIC, collisionFilterMask: ALL });
    const segLen = (2 * Math.PI * radius) / segments;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const q = new CANNON.Quaternion();
      q.setFromEuler(0, -a, 0);
      b.addShape(new CANNON.Box(new CANNON.Vec3(wall, height / 2, segLen / 2 + 0.01)), new CANNON.Vec3(Math.cos(a) * radius, height / 2, Math.sin(a) * radius), q);
    }
    b.addShape(new CANNON.Box(new CANNON.Vec3(radius, 0.02, radius)), new CANNON.Vec3(0, 0.02, 0));
    b.position.set(cx, 0, cz);
    this.world.addBody(b);
    return b;
  }

  step(dt: number) {
    this.world.step(1 / 60, dt, 4);
  }
}

export const tv = (v: CANNON.Vec3, out = new THREE.Vector3()) => out.set(v.x, v.y, v.z);
export const cv = (v: THREE.Vector3) => new CANNON.Vec3(v.x, v.y, v.z);
