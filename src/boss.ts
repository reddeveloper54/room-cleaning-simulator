import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Physics, GROUP } from './physics';
import { fbm, rand, clamp, makeCanvas, canvasTex } from './util';
import { ROOM } from './room';

/** SIR DUSTALOT THE UNWASHED – a giant rolling dust bunny. The final boss. */
export class DustBoss {
  group = new THREE.Group();
  ball: THREE.Mesh;
  face = new THREE.Group();
  body: CANNON.Body;
  shape: CANNON.Sphere;
  maxR = 0.48;
  minR = 0.16;
  radius = 0.48;
  hp: number;
  alive = false;
  spawned = false;
  defeated = false;
  hitCooldown = 3;
  private mode: 'chase' | 'wander' | 'windup' | 'charge' = 'wander';
  private modeT = 2;
  private wander = new THREE.Vector3();
  private chargeDir = new THREE.Vector3();
  private trailT = 0;
  private fur: THREE.Points;
  hurtT = 0;

  constructor(private scene: THREE.Scene, private physics: Physics, public maxHp: number, public speedMult: number) {
    this.hp = maxHp;
    const geo = new THREE.IcosahedronGeometry(1, 4);
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      const n = fbm(v.x * 3 + 5, v.y * 3 + v.z * 2, 4);
      v.multiplyScalar(0.9 + n * 0.25);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    const [c, g] = makeCanvas(256, 256);
    g.fillStyle = '#8f8a80';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4000; i++) {
      g.strokeStyle = `rgba(${Math.random() < 0.5 ? '200,195,185' : '90,85,78'},0.5)`;
      g.beginPath();
      const x = rand(0, 256), y = rand(0, 256);
      g.moveTo(x, y);
      g.lineTo(x + rand(-6, 6), y + rand(-6, 6));
      g.stroke();
    }
    this.ball = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: canvasTex(c), roughness: 1, flatShading: false }));
    this.ball.castShadow = true;
    this.group.add(this.ball);
    // fur
    const n = 1400;
    const fg = new THREE.BufferGeometry();
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(0.95, 1.25));
      arr.set([v.x, v.y, v.z], i * 3);
    }
    fg.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this.fur = new THREE.Points(fg, new THREE.PointsMaterial({ color: '#b5afa3', size: 0.02, transparent: true, opacity: 0.8, depthWrite: false }));
    this.ball.add(this.fur);
    // angry googly face (does not roll)
    const white = new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.3 });
    const black = new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.3 });
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), white);
      eye.position.set(sx * 0.32, 0.25, 0.88);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), black);
      pupil.position.set(0, 0, 0.17);
      pupil.name = 'pupil';
      eye.add(pupil);
      this.face.add(eye);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.07, 0.06), black);
      brow.position.set(sx * 0.3, 0.52, 0.95);
      brow.rotation.z = sx * -0.45;
      this.face.add(brow);
    }
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.04, 8, 16, Math.PI), black);
    mouth.position.set(0, -0.25, 0.92);
    mouth.rotation.z = 0;
    this.face.add(mouth);
    // crown (he's a knight. obviously)
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.22, 8, 1, true), new THREE.MeshStandardMaterial({ color: '#f1c40f', metalness: 0.9, roughness: 0.25, side: THREE.DoubleSide }));
    crown.position.set(0, 1.0, 0);
    crown.rotation.z = 0.25;
    this.face.add(crown);
    this.group.add(this.face);
    this.group.visible = false;
    this.scene.add(this.group);

    this.shape = new CANNON.Sphere(this.maxR);
    this.body = new CANNON.Body({
      mass: 6,
      shape: this.shape,
      material: physics.bouncyMat,
      linearDamping: 0.35,
      angularDamping: 0.2,
      collisionFilterGroup: GROUP.BOSS,
      collisionFilterMask: GROUP.STATIC | GROUP.ITEM | GROUP.PLAYER | GROUP.RAGDOLL,
    });
  }

  spawn(pos: THREE.Vector3) {
    this.spawned = true;
    this.alive = true;
    this.body.position.set(pos.x, pos.y, pos.z);
    this.body.velocity.set(rand(-1, 1), 0, 2.5);
    this.physics.world.addBody(this.body);
    this.group.visible = true;
    this.mode = 'wander';
    this.modeT = 2;
    this.pickWander();
  }

  private pickWander() {
    this.wander.set(rand(ROOM.minX + 1, ROOM.maxX - 1.2), 0, rand(ROOM.minZ + 1.2, ROOM.maxZ - 0.8));
  }

  setRadius(r: number) {
    this.radius = r;
    this.shape.radius = r;
    this.shape.updateBoundingSphereRadius();
    this.body.updateBoundingRadius();
    this.body.updateMassProperties();
  }

  /** returns true when defeated by this hit */
  damage(amount: number) {
    if (!this.alive) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.hurtT = 0.15;
    this.setRadius(this.minR + (this.maxR - this.minR) * (this.hp / this.maxHp));
    if (this.hp <= 0) {
      this.alive = false;
      this.defeated = true;
      this.group.visible = false;
      this.physics.world.removeBody(this.body);
      return true;
    }
    return false;
  }

  get position() {
    return new THREE.Vector3(this.body.position.x, this.body.position.y, this.body.position.z);
  }

  /** returns 'hit' when it bowls the player over */
  update(dt: number, player: THREE.Vector3, playerDown: boolean, onTrail: (p: THREE.Vector3, r: number) => void): 'hit' | null {
    if (!this.alive) return null;
    const pos = this.position;
    this.group.position.copy(pos);
    this.ball.scale.setScalar(this.radius * (this.hurtT > 0 ? 1.12 : 1));
    this.ball.quaternion.set(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);
    this.face.scale.setScalar(this.radius);
    this.hurtT -= dt;
    const toPlayer = player.clone().sub(pos).setY(0);
    const dist = toPlayer.length();
    const yaw = Math.atan2(toPlayer.x, toPlayer.z);
    this.face.rotation.y = yaw;
    this.face.position.y = Math.sin(performance.now() / 120) * 0.02;
    // googly pupils jiggle
    this.face.children.forEach((c) => {
      const p = c.getObjectByName('pupil');
      if (p) p.position.set(Math.sin(performance.now() / 70 + c.id) * 0.04, Math.cos(performance.now() / 90) * 0.04, 0.17);
    });

    this.modeT -= dt;
    let force = new THREE.Vector3();
    const sp = this.speedMult;
    switch (this.mode) {
      case 'wander': {
        const d = this.wander.clone().sub(pos).setY(0);
        if (d.length() < 0.5) this.pickWander();
        force = d.normalize().multiplyScalar(25 * sp);
        if (this.modeT <= 0) { this.mode = playerDown ? 'wander' : 'chase'; this.modeT = rand(3, 5); }
        break;
      }
      case 'chase':
        force = toPlayer.clone().normalize().multiplyScalar(32 * sp);
        if (this.modeT <= 0) {
          if (dist < 4 && Math.random() < 0.6) { this.mode = 'windup'; this.modeT = 0.9; }
          else { this.mode = 'wander'; this.modeT = rand(2, 3); this.pickWander(); }
        }
        break;
      case 'windup':
        this.body.velocity.x *= 0.9;
        this.body.velocity.z *= 0.9;
        this.group.position.x += rand(-0.03, 0.03);
        this.chargeDir.copy(toPlayer).normalize();
        if (this.modeT <= 0) {
          this.mode = 'charge';
          this.modeT = 0.8;
          this.body.velocity.set(this.chargeDir.x * 6 * sp, 1.5, this.chargeDir.z * 6 * sp);
        }
        break;
      case 'charge':
        if (this.modeT <= 0) { this.mode = 'wander'; this.modeT = rand(2.5, 4); this.pickWander(); }
        break;
    }
    this.body.applyForce(new CANNON.Vec3(force.x, 0, force.z), this.body.position);
    const hv = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    const maxV = (this.mode === 'charge' ? 7 : 2.6) * sp;
    if (hv > maxV) {
      this.body.velocity.x *= maxV / hv;
      this.body.velocity.z *= maxV / hv;
    }
    this.trailT -= dt;
    if (this.trailT <= 0 && pos.y < this.radius + 0.1) {
      this.trailT = 0.12;
      onTrail(new THREE.Vector3(pos.x, 0.01, pos.z), this.radius * 0.8);
    }
    this.hitCooldown -= dt;
    if (!playerDown && this.hitCooldown <= 0 && dist < this.radius + 0.38 && hv > 1.6) {
      this.hitCooldown = 4;
      return 'hit';
    }
    return null;
  }

  get modeName() {
    return this.mode;
  }
  get healthFrac() {
    return clamp(this.hp / this.maxHp, 0, 1);
  }
}
