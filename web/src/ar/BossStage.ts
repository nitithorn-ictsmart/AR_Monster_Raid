import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// camera = เปิดกล้องเป็นฉากหลัง บอสโผล่ทันทีไม่ต้องสแกนป้าย (ค่าเริ่มต้น)
// ar = สแกนป้ายด้วย MindAR บอสโผล่บนป้าย | plain = ไม่ใช้กล้อง
export type StageMode = 'camera' | 'ar' | 'plain';
export interface StageOptions {
  mode: StageMode;
  modelUrl: string;
  mindUrl: string;
  onTargetFound?: () => void;
  onTargetLost?: () => void;
}

// บอสสร้างจาก primitive: ใช้เมื่อยังไม่มีไฟล์ .glb จริง หรือโหลดไฟล์ไม่สำเร็จ
// เลือกรูปร่างจากชื่อไฟล์ใน model_url (เช่น /assets/boss/meeting-slime.glb → slime) ไม่ตรงกับตัวไหนใช้มังกร
function buildDragonBoss(): THREE.Group {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0x7a1fa2, roughness: 0.5, metalness: 0.2 });
  const belly = new THREE.MeshStandardMaterial({ color: 0xf2b84b, roughness: 0.6 });
  const horn = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.3 });
  const eye = new THREE.MeshStandardMaterial({ color: 0xff2b2b, emissive: 0xff0000, emissiveIntensity: 2 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), skin);
  body.scale.set(1, 1.15, 0.9);
  g.add(body);
  const front = new THREE.Mesh(new THREE.SphereGeometry(0.38, 24, 16), belly);
  front.scale.set(1, 1.2, 0.5);
  front.position.set(0, -0.08, 0.28);
  g.add(front);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.33, 32, 24), skin);
  head.position.set(0, 0.72, 0.08);
  g.add(head);
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.18, 0.3), skin);
  snout.position.set(0, 0.64, 0.36);
  g.add(snout);
  for (const s of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.32, 12), horn);
    h.position.set(0.17 * s, 1.0, 0.02);
    h.rotation.z = -0.35 * s;
    g.add(h);
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 12), eye);
    e.position.set(0.12 * s, 0.8, 0.34);
    g.add(e);
    const wing = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.9, 3), new THREE.MeshStandardMaterial({ color: 0x4a0f66, side: THREE.DoubleSide }));
    wing.scale.set(1, 1, 0.1);
    wing.position.set(0.62 * s, 0.35, -0.2);
    wing.rotation.z = 1.1 * s;
    wing.name = s < 0 ? 'wingL' : 'wingR';
    g.add(wing);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.28, 4, 8), skin);
    arm.position.set(0.48 * s, 0.05, 0.18);
    arm.rotation.z = 0.7 * s;
    g.add(arm);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.2, 4, 8), skin);
    leg.position.set(0.24 * s, -0.62, 0.05);
    g.add(leg);
  }
  return g;
}

// Meeting Slime: เจลลี่เขียวตัวอ้วน ตาโต
function buildSlimeBoss(): THREE.Group {
  const g = new THREE.Group();
  const gel = new THREE.MeshStandardMaterial({ color: 0x3ddc84, roughness: 0.25, metalness: 0.1 });
  const shine = new THREE.MeshStandardMaterial({ color: 0xc8ffe0, roughness: 0.2 });
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
  const pupil = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 });
  const mouth = new THREE.MeshStandardMaterial({ color: 0x1b5e3a, roughness: 0.5 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.62, 32, 24), gel);
  body.scale.set(1.15, 0.9, 1);
  g.add(body);
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.4, 24, 16), gel);
  top.position.set(0, 0.5, 0);
  top.scale.set(1, 0.8, 0.9);
  g.add(top);
  const spot = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 12), shine);
  spot.position.set(-0.28, 0.68, 0.3);
  g.add(spot);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 16), white);
    eye.position.set(0.24 * s, 0.22, 0.52);
    g.add(eye);
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 12), pupil);
    p.position.set(0.24 * s, 0.2, 0.65);
    g.add(p);
    const blob = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 12), gel);
    blob.position.set(0.72 * s, -0.25, 0.1);
    g.add(blob);
  }
  const m = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 8, 20, Math.PI), mouth);
  m.position.set(0, -0.08, 0.6);
  m.rotation.z = Math.PI;
  g.add(m);
  return g;
}

// Bug Bot: หุ่นยนต์กล่องตาแดง มีหนวดเสาอากาศ
function buildBotBoss(): THREE.Group {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x5f7a99, roughness: 0.35, metalness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x24303f, roughness: 0.5, metalness: 0.5 });
  const warn = new THREE.MeshStandardMaterial({ color: 0xffb703, roughness: 0.5 });
  const eye = new THREE.MeshStandardMaterial({ color: 0xff2b2b, emissive: 0xff0000, emissiveIntensity: 2 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.6), metal);
  g.add(body);
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.05), dark);
  panel.position.set(0, -0.05, 0.32);
  g.add(panel);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.62), warn);
  stripe.position.set(0, -0.32, 0);
  g.add(stripe);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.45, 0.5), metal);
  head.position.set(0, 0.7, 0);
  g.add(head);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 8), dark);
  stem.position.set(0, 1.08, 0);
  g.add(stem);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 12), eye);
  tip.position.set(0, 1.26, 0);
  g.add(tip);
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 12), eye);
    e.position.set(0.16 * s, 0.72, 0.26);
    g.add(e);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.45, 4, 8), dark);
    arm.position.set(0.62 * s, 0.05, 0.05);
    arm.rotation.z = 0.35 * s;
    g.add(arm);
    const claw = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.22, 4), warn);
    claw.position.set(0.78 * s, -0.25, 0.05);
    claw.rotation.z = Math.PI * (s < 0 ? -0.9 : 0.9);
    g.add(claw);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.4, 0.28), dark);
    leg.position.set(0.26 * s, -0.68, 0);
    g.add(leg);
  }
  return g;
}

function buildPlaceholderBoss(url: string): THREE.Group {
  const file = (url.split('/').pop() || '').toLowerCase();
  if (file.includes('slime')) return buildSlimeBoss();
  if (file.includes('bot')) return buildBotBoss();
  return buildDragonBoss();
}

async function loadBoss(url: string): Promise<THREE.Object3D> {
  try {
    const gltf = await new GLTFLoader().loadAsync(url);
    const obj = gltf.scene;
    // ปรับให้สูงประมาณ 1.6 หน่วย ตรงกลาง
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const s = 1.6 / Math.max(size.x, size.y, size.z || 1);
    obj.scale.setScalar(s);
    const c = box.getCenter(new THREE.Vector3()).multiplyScalar(s);
    obj.position.sub(c);
    const wrap = new THREE.Group();
    wrap.add(obj);
    return wrap;
  } catch {
    return buildPlaceholderBoss(url);
  }
}

const FLASH = { tap: 0xffffff, critical: 0xff5a00, ultimate: 0xffd400, overdrive: 0x35e0ff, rally: 0xff4fd8 } as const;
const PARTICLES = { tap: 4, critical: 30, ultimate: 60, overdrive: 35, rally: 45 } as const;

export class BossStage {
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private mindar?: { stop(): void; renderer: THREE.WebGLRenderer };
  private boss!: THREE.Object3D;
  private holder = new THREE.Group();
  private shake = 0;
  private flash = 0;
  private flashColor = new THREE.Color(0xffffff);
  private particles: { mesh: THREE.Mesh; v: THREE.Vector3; life: number }[] = [];
  private clock = new THREE.Clock();
  private disposed = false;
  private resizeObs?: ResizeObserver;
  private flashMats: THREE.MeshStandardMaterial[] = [];

  private constructor(private container: HTMLElement, private opts: StageOptions) {}

  static async create(container: HTMLElement, opts: StageOptions): Promise<BossStage> {
    const stage = new BossStage(container, opts);
    await stage.init();
    return stage;
  }

  private async init() {
    this.boss = await loadBoss(this.opts.modelUrl);
    this.boss.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && 'emissive' in m) this.flashMats.push(m);
    });
    this.holder.add(this.boss);

    if (this.opts.mode === 'ar') {
      const { MindARThree } = await import('mind-ar/dist/mindar-image-three.prod.js');
      const mindar = new MindARThree({
        container: this.container,
        imageTargetSrc: this.opts.mindUrl,
        uiScanning: 'no', uiLoading: 'no',
        filterMinCF: 0.0001, filterBeta: 0.001,
      });
      this.mindar = mindar;
      this.renderer = mindar.renderer;
      this.scene = mindar.scene;
      this.camera = mindar.camera;
      const anchor = mindar.addAnchor(0);
      // ป้ายอยู่บนระนาบ XY (กว้าง 1 หน่วย) ให้บอสยืนโผล่ออกมาจากป้าย
      this.holder.scale.setScalar(0.7);
      this.holder.position.set(0, 0, 0.45);
      this.holder.rotation.x = Math.PI / 2; // ยืนตั้งฉากกับป้าย
      anchor.group.add(this.holder);
      anchor.onTargetFound = () => this.opts.onTargetFound?.();
      anchor.onTargetLost = () => this.opts.onTargetLost?.();
      this.addLights();
      await mindar.start(); // ขอสิทธิ์กล้อง: ถ้าไม่ได้จะ throw
    } else {
      if (this.opts.mode === 'camera') await this.startCameraBackground(); // ขอสิทธิ์กล้อง: ถ้าไม่ได้จะ throw
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      Object.assign(this.renderer.domElement.style, { position: 'absolute', inset: '0' });
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      this.container.appendChild(this.renderer.domElement);
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
      this.camera.position.set(0, 0.4, 3.6);
      this.camera.lookAt(0, 0.2, 0);
      this.scene.add(this.holder);
      this.addLights();
      const resize = () => {
        const w = this.container.clientWidth, h = this.container.clientHeight;
        this.renderer.setSize(w, h);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
      };
      resize();
      this.resizeObs = new ResizeObserver(resize);
      this.resizeObs.observe(this.container);
      this.opts.onTargetFound?.();
    }
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // วิดีโอจากกล้องหลังเป็นฉากหลัง แล้ววาดบอสบน canvas โปร่งใสทับด้านบน (ไม่ต้องจับป้าย)
  private async startCameraBackground() {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', ''); // iOS Safari
    Object.assign(video.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover' });
    video.srcObject = stream;
    this.container.appendChild(video);
    await video.play();
  }

  private addLights() {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x332244, 1.6));
    const d = new THREE.DirectionalLight(0xffffff, 1.8);
    d.position.set(1, 2, 3);
    this.scene.add(d);
  }

  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    const arMode = this.opts.mode === 'ar';
    // idle: หายใจ + กระพือปีก
    this.boss.position.y = Math.sin(t * 2) * 0.03;
    this.boss.rotation.y = arMode ? Math.sin(t * 0.6) * 0.3 : Math.sin(t * 0.5) * 0.5;
    for (const n of ['wingL', 'wingR']) {
      const w = this.boss.getObjectByName(n);
      if (w) w.rotation.y = Math.sin(t * 6) * 0.35 * (n === 'wingL' ? 1 : -1);
    }
    // โดนตี: สั่น + กระพริบ
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 4);
      this.holder.position.x = (Math.random() - 0.5) * 0.08 * this.shake;
    } else this.holder.position.x = 0;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 5);
    for (const m of this.flashMats) {
      m.emissive.copy(this.flashColor).multiplyScalar(this.flash * 0.8);
    }
    // อนุภาค
    for (const p of this.particles) {
      p.life -= dt;
      p.mesh.position.addScaledVector(p.v, dt);
      p.v.y -= dt * 2;
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, p.life);
    }
    for (const p of this.particles.filter((x) => x.life <= 0)) {
      this.holder.remove(p.mesh);
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
    }
    this.particles = this.particles.filter((x) => x.life > 0);
    this.renderer.render(this.scene, this.camera);
  }

  hit(kind: 'tap' | 'critical' | 'ultimate' | 'overdrive' | 'rally') {
    const big = kind !== 'tap';
    this.shake = big ? 2 : Math.min(1, this.shake + 0.4);
    this.flash = big ? 1.5 : 0.6;
    this.flashColor.set(FLASH[kind]);
    const n = PARTICLES[kind];
    if (this.particles.length > 150) return;
    for (let i = 0; i < n; i++) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(big ? 0.04 : 0.025, 6, 6),
        new THREE.MeshBasicMaterial({ color: this.flashColor.clone().offsetHSL(Math.random() * 0.1, 0, 0), transparent: true }),
      );
      mesh.position.set((Math.random() - 0.5) * 0.4, 0.3 + Math.random() * 0.4, 0.4);
      const v = new THREE.Vector3((Math.random() - 0.5) * 2.5, Math.random() * 2, (Math.random() - 0.2) * 1.5);
      if (big) v.multiplyScalar(1.6);
      this.holder.add(mesh);
      this.particles.push({ mesh, v, life: big ? 1.2 : 0.5 });
    }
  }

  setDefeated() {
    this.boss.scale.setScalar(0.6);
    this.flashColor.set(0x888888);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObs?.disconnect();
    this.renderer?.setAnimationLoop(null);
    try { this.mindar?.stop(); } catch { /* ignore */ }
    this.renderer?.dispose();
    this.renderer?.domElement.remove();
    // MindAR และโหมด camera ใส่ video ไว้ใน container ต้องหยุดกล้องและลบออกด้วย
    this.container.querySelectorAll('video').forEach((v) => {
      (v.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
      v.remove();
    });
  }
}
