# AR Monster Raid: ตีบอสกลางออฟฟิศ

เว็บแอป WebAR ให้พนักงานสแกน QR บนจอทีวีที่โถงกลาง พิมพ์ชื่อ แล้วเรียกบอสออกมาบนกล้องมือถือ (ไม่ต้องสแกนป้าย) ช่วยกันแตะรัวหรือตอบควิซเพื่อชาร์จสกิล หลอดเลือดบอสบนจอทีวีจะลดลงแบบเรียลไทม์ ถ้าเลือดเหลือ 0 ทันเวลา ทั้งบริษัทได้รับรางวัล

## เอกสารอ้างอิง (Source of truth)

ต้องทำตามเอกสารในโฟลเดอร์ `Dev Design and Scope/` ถ้าโค้ดกับเอกสารไม่ตรงกัน ให้ยึดเอกสารเป็นหลัก

- `Dev Design and Scope/ar_monster_raid_technical_blueprint_ubuntu_nginx_pm2_edition.html`: สถาปัตยกรรม, API, ความปลอดภัย, Nginx, PM2, Backup, สเปก VM
- `Dev Design and Scope/AR Monster Raid Flowcharts.html`: flow การรุมตีบอส, สถาปัตยกรรม, ขั้นตอน deploy และ backup

## สถาปัตยกรรม (ตาม Blueprint)

`Cloudflare Edge → cloudflared → Nginx 127.0.0.1:8080 → Node.js 5 services (PM2) → PostgreSQL 192.168.100.99:5433 / Redis 127.0.0.1:6379`

> **VM (19 ธ.ค. 2026):** `toshiba-vm` = admin@192.168.100.88 (ใช้ alias ใน ~/.ssh/config), Ubuntu **26.04**, 2 vCPU / 3.3 GB / 30 GB (**ต่ำกว่าสเปก Blueprint** ต้องดูผล load test)
> - **เครื่องนี้ใช้ร่วมกับระบบอื่น**: PM2 ของ admin รัน `bookshop` (:3000) และ `todo-list` (:3001), Nginx มี site `bookshop`/`todo` ที่ :80 และ :8081, PostgreSQL 18 ของเครื่องอยู่ที่ :5432 → **ห้ามแก้หรือปิดของเหล่านี้**, UFW ต้องเปิด 22 80 8081, ทุกอย่างของ Raid ใน Nginx ที่อยู่นอก server ต้องขึ้นต้นด้วย `raid_`
> - sudo ต้องใส่รหัส → ผู้ใช้รัน `setup-ubuntu.sh` เอง หลังจากนั้น setup จะให้สิทธิ์ admin สั่งงานในนาม `arraid` ได้โดยไม่ต้องใส่รหัส (ไม่ใช่ root) เพื่อให้ `deploy.sh` ไม่ต้องใช้รหัส sudo
> - แอปรันด้วย user `arraid` (PM2 แยกต่างหาก) อยู่ที่ /opt/ar-raid และ /var/www/ar-raid

> **ตัดสินใจแล้ว (19 ธ.ค. 2026):** production ใช้ PostgreSQL 17.6 ตัวเดิมที่ `192.168.100.99:5433` (เครื่อง Windows) ไม่ติดตั้ง PostgreSQL บน VM ตามที่ Blueprint เขียนไว้ บน VM มีแค่ Redis กับ `postgresql-client-17` (ไว้ใช้ pg_dump)
> - VM ต้องต่อไปที่ 192.168.100.99:5433 ได้: ต้องเปิด Windows Firewall และเพิ่ม `pg_hba.conf` ให้รับ IP ของ VM
> - PostgreSQL ไม่ได้อยู่บนเส้นทางที่ทุกการโจมตีต้องผ่าน (HP อยู่ใน Redis ส่วน log ใช้ batch insert ทุก 1 วินาที) ถ้า DB หลุดชั่วคราว เกมยังเล่นต่อได้ และ log จะถูกส่งใหม่ภายหลัง แต่ login/ควิซ/admin จะใช้ไม่ได้ในช่วงนั้น
> - แอปควรใช้ user `raid_app` ที่สิทธิ์จำกัด (`db/create-app-user.sql`) ส่วน `db-init` / `db:reset-game` ให้รันด้วย `postgres`

| Path | Service | Port | หน้าที่ |
|---|---|---|---|
| `/` | React + TS build | – | Nginx เสิร์ฟจาก `/var/www/ar-raid/dist` |
| `/api/auth/*` | auth-service | 3011 | ผู้เล่นเข้าด้วยชื่อ (`/join`), admin ล็อกอินด้วยรหัส + รหัสผ่าน (`/login`), ออก JWT |
| `/api/boss/*` | boss-service | 3012 | ข้อมูลบอส, HP, ควิซ, ไฟล์ `.mind` |
| `/api/attack/*` | attack-service | 3013 (cluster 2x) | รับดาเมจ/สกิล, Nonce, Cooldown, Damage Cap, `DECRBY` HP, `ZSET` Top Damage |
| `/api/raid-status` | raid-status-service | 3014 | WebSocket ส่ง HP, เวลา, Top Damage ไปจอทีวี (ตัด SSE ออกเพราะไม่มีใครใช้) |
| `/api/admin/*` | admin-service | 3015 | ตั้งค่าบอส, ควิซ, เริ่ม/หยุดชั่วคราว/ดำเนินการต่อ/สิ้นสุด Raid, สรุปผล |

Stack: React + TypeScript (Vite), Three.js/A-Frame + MindAR, Node.js 22 LTS, PostgreSQL, Redis, Nginx, PM2, Cloudflare Tunnel, Ubuntu 24.04 LTS

### กฎสำคัญ (ห้ามละเมิด)
- ดาเมจคำนวณที่ Server เท่านั้น ห้ามเชื่อค่าที่ Client ส่งมา
- ทุกการโจมตีต้องมี JWT + Nonce ที่ใช้ได้ครั้งเดียว
- หัก HP ด้วย Redis `DECRBY` และจัดอันดับด้วย `ZSET` เท่านั้น ส่วน PostgreSQL ใช้เก็บ log อย่างเดียว
- `attack-service` รัน 2 instance จึงห้ามเก็บ state ไว้ในหน่วยความจำของ process ให้เก็บใน Redis ทั้งหมด
- ส่งข้อมูลไปจอทีวีผ่าน Redis Pub/Sub
- ตรวจคำตอบควิซที่ Server ก่อนปลดล็อกสกิล Critical/Ultimate
- ใช้ Parameterized query ทุกครั้ง, เก็บ secret ใน `.env` (chmod 600), จำกัด CORS ให้ใช้ได้เฉพาะโดเมนบริษัท
- ต้องเปิดผ่าน HTTPS เท่านั้น ไม่อย่างนั้นกล้องมือถือจะไม่ทำงาน

## โครงสร้างโปรเจกต์ (repo นี้)

```
services/
  shared/               # db, redis, jwt, logger, config ที่ทุก service ใช้ร่วมกัน
  auth-service/         # :3011
  boss-service/         # :3012
  attack-service/       # :3013
  raid-status-service/  # :3014
  admin-service/        # :3015
web/                    # React + TS (Vite): /play (มือถือ AR), /tv (จอทีวี), /admin  — แยกจาก workspaces
  src/ar/BossStage.ts   # three.js 3 โหมด: camera (ค่าเริ่มต้น กล้องเป็นฉากหลัง บอสโผล่ทันทีไม่ต้องสแกน) / ar (MindAR สแกนป้าย) / plain (ไม่ใช้กล้อง), บอสสำรองเมื่อไม่มี .glb
  src/attackClient.ts   # nonce chain + รวมการแตะส่งทุก `TAP_SEND_EVERY_MS` (Server กำหนด ค่าเริ่มต้น 1000ms)
  src/skills.ts         # รายชื่อสกิล 4 แบบ (ต้องตรงกับ services/shared/src/skills.js)
  src/audio.ts          # เสียงประกอบ (Web Audio + <audio>) ไฟล์อยู่ public/assets/audio (CC0)
  public/assets/targets # boss.mind + boss-trigger.png (ตอนนี้เป็นรูปตัวอย่างของ MindAR)
  public/assets/boss    # วาง boss.glb ที่นี่ (ยังไม่มี → ใช้บอสสำรองที่สร้างจากรูปทรงพื้นฐาน)
db/                     # schema.sql, seed.sql (บอส + ควิซ ใช้บน prod ได้), seed-dev.sql (พนักงานปลอม 300 คน)
scripts/                # db-init, dev-all, db-reset-game-data (import-employees ไม่ใช้แล้ว เพราะผู้เล่นเข้าด้วยชื่อ)
infra/
  nginx/ar-raid         # → /etc/nginx/sites-available/ar-raid
  ecosystem.config.cjs  # → /opt/ar-raid/
  cloudflared/config.yml
  backup-ar-raid.sh     # → /usr/local/bin/ + cron 02:00
  setup-ubuntu.sh       # ติดตั้ง VM ตาม Blueprint ข้อ 4
  deploy.sh             # build + tar + ssh ขึ้น VM + pm2 startOrReload
tests/smoke.js          # ทดสอบ API ครบ flow (เข้าด้วยชื่อ, 4 สกิล, pause/resume/สิ้นสุด) ⚠️ สร้างข้อมูลทดสอบใน DB ที่ใช้ร่วมกัน
tests/load/raid-load.js # load test N คน + ตรวจดาเมจตรงกัน 3 แหล่ง
```

## เครื่อง Dev (Windows)

- มี Node 26, npm, git
- มี PostgreSQL 19 client/server บนเครื่อง (`C:\Program Files\PostgreSQL\19\bin\psql.exe` ยังไม่อยู่ใน PATH) แต่ DB ที่ใช้จริงอยู่ที่ `192.168.100.99:5433` (**PG 17.6 บน Windows**) → pg_dump บน VM ต้องเป็นเวอร์ชัน 17 ขึ้นไป (setup-ubuntu.sh ติดตั้งจาก PGDG ให้)
- **ไม่มี** Redis และ Docker → ถ้าไม่ได้ตั้งค่า `REDIS_URL` ใน dev ให้ใช้ in-memory adapter แทน (รันแบบ instance เดียวเท่านั้น) ห้ามใช้ adapter นี้ใน production
- ใช้ Node 22 LTS กับ production (ตาม Blueprint) ห้ามใช้ API ที่มีเฉพาะใน Node 26
- DB `192.168.100.99:5433` ใช้ร่วมกันทั้ง dev และ production (ค่าทั้งหมดอยู่ใน `.env` ห้าม commit ไฟล์นี้) → ก่อนวันจริงต้องล้างข้อมูลทดสอบ และ**ห้ามรัน load test ใส่ DB นี้ระหว่างที่มีงานจริง**
- Raid ใช้ port **3011–3015** ทั้ง dev และ production (ต่างจาก Blueprint ที่เขียน 3001–3005 เพราะบน VM มี todo-list ใช้ 3001 อยู่)
- คำสั่ง (root): `npm run db:init` (schema + seed + พนักงานปลอม + admin), `npm run dev` (5 service ใน process เดียว), `npm run test:smoke`, `npm run test:load -- --players 300 --seconds 60 [--base https://...]`, `npm run db:import-employees -- file.csv`, `npm run db:reset-game -- --yes [--fake-employees]`
- Web: `cd web && npm install --ignore-scripts` (**ต้องใส่ --ignore-scripts** เพราะ mind-ar ดึง `canvas` ที่เป็น native module และคอมไพล์บน Node 26 ไม่ได้ ฝั่ง browser ไม่ได้ใช้), `npx vite --port 5174` → https://localhost:5174 (port 5173 ถูกโปรเจกต์ AR Treasure Hunt ใช้อยู่) (proxy ไปที่ 3101–3105), `npm run build`
- ล็อก `three@0.160.1` ไว้ เพราะ mind-ar 1.2.5 ยังเรียก `sRGBEncoding` ซึ่ง three r162+ ตัดออกแล้ว ห้ามอัปเกรด
- loopback ของเครื่อง dev นี้รับได้ราว 300–400 req/s (Node http เปล่า ๆ ก็ได้เท่านี้) → ตัวเลข latency/throughput จาก load test บนเครื่องนี้ใช้อ้างอิงไม่ได้ ต้องวัดบน VM

## ความปลอดภัยและกฎการเขียนโค้ด (ตรวจแล้ว 19 ธ.ค. 2026)
- **ห้าม hardcode**: รหัสผ่าน/secret/host/IP/URL ของ API ต้องอยู่ใน `.env` เท่านั้น (`assertConfig()` จะไม่ยอม start ถ้าขาดค่า) ฝั่ง web เรียก `/api/...` แบบ relative ห้ามใส่โดเมน ส่วน tests อ่าน ADMIN_* จาก `.env`
- **โค้ดเรียบง่าย**: ไม่เพิ่ม endpoint หรือ feature ที่ไม่มีใครเรียกใช้ (ตัด SSE และ DELETE quiz ออกแล้ว) ไม่เพิ่ม library ถ้า Node มีให้อยู่แล้ว
- **กันข้อมูลรั่ว**: build ไม่มี source map, `.gitignore` กัน `.env*`/`*.csv`/`*.backup`/`*.pem`, deploy ไม่ส่ง `.env` ขึ้นไป, error 5xx ไม่ส่ง stack ให้ client, nginx log แค่ path ไม่เก็บ query string (`?token=`/`?key=`) และไม่เก็บ header, เทียบ TV key ด้วย timingSafeEqual
- Nginx: CSP + HSTS + X-Frame-Options + nosniff + Permissions-Policy (อนุญาตกล้องเฉพาะ self), rate limit `/api/attack` ต่อผู้ใช้ และ `/api/auth` ต่อ IP (burst 300 รองรับคนทั้งออฟฟิศ login พร้อมกัน) ⚠️ CSP ต้องทดสอบกับโหมด AR บนมือถือจริงก่อน
- DB: ต่อผ่าน LAN แบบไม่เข้ารหัส ถ้าเปิด SSL ที่ PostgreSQL แล้วให้ตั้ง `DB_SSL=true`

## รายการ API ทั้งหมด (ไว้ยิงทดสอบใน Postman)
Base URL production: `https://ar-raid.ictsmart.co.th` ทุก endpoint ที่มี 🔒 ต้องใส่ Header `Authorization: Bearer <token>` (ผู้เล่นได้จาก `/join`, admin ได้จาก `/login`) ⚠️ ยิง start/stop/สร้างบอส บน production จะสร้างข้อมูลจริงใน DB ทำเฉพาะตอนไม่มีงาน และล้างก่อนวันจริง, Nginx จำกัดอัตรา `/api/attack` ต่อ token และ `/api/auth` ต่อ IP (อาจได้ 429)

| Method | Path | Body / หมายเหตุ |
|---|---|---|
| POST | `/api/auth/join` | `{name, deviceKey}` ผู้เล่นเข้าด้วยชื่อ (409 `name_taken`, 400 `invalid_name`) |
| POST | `/api/auth/login` | `{employeeCode, password}` เฉพาะ admin |
| GET | `/api/auth/me` 🔒 | ดูข้อมูลจาก token |
| GET | `/api/boss/current` 🔒 | บอสกับ HP ปัจจุบัน |
| GET | `/api/boss/quiz?skill=` 🔒 | สุ่มควิซของสกิล (`critical`/`overdrive`/`rally`/`ultimate`) |
| POST | `/api/boss/quiz/answer` 🔒 | `{quizId, answerIndex}` ตอบถูกได้ charge 1 ครั้ง (ไม่ตรงข้อที่ค้างอยู่ → 409 `quiz_expired`) |
| POST | `/api/attack/session` 🔒 | ได้ nonce แรก + `sendEveryMs` |
| POST | `/api/attack/tap` 🔒 | `{nonce, taps}` |
| POST | `/api/attack/skill` 🔒 | `{nonce, skill}` |
| GET | `/api/raid-status` | สถานะ Raid แบบ HTTP |
| WS | `/api/raid-status/ws?key=TV_DISPLAY_KEY` | จอทีวี (Postman: New → WebSocket) |
| GET/POST | `/api/admin/bosses` 🔒 | ดู/สร้างบอส (admin) |
| PUT | `/api/admin/bosses/:id` 🔒 | แก้บอส |
| GET/POST | `/api/admin/quizzes` 🔒 | ดู/สร้างควิซ |
| PUT | `/api/admin/quizzes/:id` 🔒 | แก้ควิซ |
| GET | `/api/admin/raid` 🔒 | สถานะ Raid ปัจจุบัน |
| POST | `/api/admin/raid/start` `/pause` `/resume` `/stop` 🔒 | ควบคุม Raid (stop = สิ้นสุด) |
| GET | `/api/admin/raids/:id/summary` `/flags` 🔒 | สรุปผล / รายการต้องสงสัยว่าโกง |

## API โจมตี (สรุป)
- `POST /api/attack/session` → ได้ nonce มา ทุกคำตอบของ tap/skill จะส่ง nonce ถัดไปมาให้ (เป็น chain ใช้ได้ครั้งเดียว และ 1 คนมีได้ 1 chain)
- `POST /api/attack/tap {nonce, taps}`: client รวมการแตะไว้แล้วส่งทุก `TAP_SEND_EVERY_MS` (ค่าเริ่มต้น 1000ms Server ส่งค่านี้มากับ `/session`) Server จะรับไม่เกิน `MAX_TAPS_PER_SEC` × เวลาที่ผ่านไปจริง
- `GET /api/boss/quiz` → `POST /api/boss/quiz/answer` ถ้าตอบถูกจะได้ charge 1 ครั้ง → `POST /api/attack/skill {nonce, skill}`
- ควบคุม Raid (admin): `POST /api/admin/raid/start` → `/pause` (หยุดชั่วคราว: สถานะ `paused` ใน Redis เก็บ `remainingMs` เวลาไม่เดิน HP/คะแนนอยู่ครบ, ตีและตอบควิซไม่ได้ → 409 `raid_not_active` status=paused) → `/resume` (เล่นต่อจากเวลาที่เหลือ) | `/stop` = **สิ้นสุด** (ทั้งจาก running และ paused, บันทึก `stopped`) แล้ว `/start` รอบใหม่ HP เต็ม ระหว่าง running/paused เริ่มรอบใหม่ไม่ได้ (409 `raid_running` / `raid_paused`) ใน PostgreSQL ยังเป็น `running` ตอน paused (ไม่ต้องแก้ schema) บัฟ/cooldown เป็น TTL ใน Redis จึงนับต่อระหว่างหยุด
- จอทีวี: WS `/api/raid-status/ws?key=TV_DISPLAY_KEY` (หรือ `?token=JWT`) ส่ง snapshot ทุก 250ms เมื่อข้อมูลเปลี่ยน และส่ง event `raid_start` / `skill` / `last_hit` / `raid_end` ทันที

## ส่วนเพิ่ม v1.1: เสียงประกอบ, ควิซ 30 ข้อ, สกิล 4 แบบ (**ทำแล้วและขึ้น production ทั้งหมด** เหลือทดสอบเสียงบนมือถือจริง)

รายละเอียดเต็มอยู่ใน Blueprint **ข้อ 5** (`Dev Design and Scope/ar_monster_raid_technical_blueprint_ubuntu_nginx_pm2_edition.html`) ถ้าโค้ดกับเอกสารไม่ตรงให้ยึดเอกสาร สรุปที่ต้องจำ:

- **เสียง:** เพลงหลักเล่นที่จอทีวี `/tv` (ต่อลำโพงโถงกลาง) ส่วนมือถือมีแต่เอฟเฟกต์สั้น ๆ **ปิดเพลงพื้นหลังเป็นค่าเริ่มต้น** (คนเกือบ 300 คนอยู่ห้องเดียวกัน) ใช้ Web Audio API ไฟล์เดียว `web/src/audio.ts` ไม่เพิ่ม library ไฟล์ mp3 อยู่ที่ `web/public/assets/audio/` รวม ≤ ~3 MB เสียงต้องเริ่มหลังผู้ใช้แตะ (autoplay policy) ไม่ต้องแก้ฝั่ง Server เพิ่ม mp3 ใน location cache 1 ชม. ของ Nginx (CSP มี `media-src 'self'` แล้ว) ใช้เฉพาะไฟล์ที่ใช้ได้ถูกลิขสิทธิ์ และจดแหล่งที่มาใน `LICENSE.md`
- **สกิล 4 แบบ (ปรับสมดุล 19 ธ.ค. ก่อนซ้อม ดู Blueprint 5.9):** `critical` (1,000) / `ultimate` (5,000) + `overdrive` (บัฟส่วนตัว ดาเมจแตะ ×3 นาน 10 วินาที) + `rally` (บัฟทั้งทีม ดาเมจแตะ ×2 นาน 8 วินาที cooldown ทั้งรอบ 60 วินาที) **HP บอสแนะนำ ≈ 1,000 × จำนวนคน × จำนวนนาที** (Deadline Dragon = 1,500,000 สำหรับ ~150 คน 10 นาที, VM 2 vCPU ไม่ควรเกิน ~2M/10 นาที) smoke อ่านตัวเลขจาก config บัฟบวกกันไม่คูณ (สูงสุด ×4) ค่าทั้งหมดอยู่ใน `.env` (`OVERDRIVE_MULT/SEC`, `RALLY_MULT/SEC/COOLDOWN_SEC`)
  - บัฟเก็บใน Redis ด้วย TTL เท่านั้น (`raid:{id}:buff:team`, `raid:{id}:buff:{empId}`, `raid:{id}:rally-cd`) **ห้ามเก็บใน process** ตัวคูณคำนวณที่ Server ใน `/api/attack/tap` ด้วย `MGET` ครั้งเดียว Client ส่งตัวคูณมาเองไม่ได้
  - Rally ซ้ำในช่วง cooldown → 409 `rally_cooldown` และ **ไม่เสีย charge**
  - ต้อง migration DB ขยาย CHECK ของ `quizzes.skill` และ `damage_logs.kind` (DB ใช้ร่วมกับ production ห้ามลบข้อมูลเดิม)
- **ควิซ 30 ข้อ:** Critical 10 / Overdrive 7 / Rally 7 / Ultimate 6 ผู้เล่น**เลือกสกิลก่อน** แล้ว `GET /api/boss/quiz?skill=...` สุ่มจากกลุ่มของสกิลนั้น (ไม่ส่ง skill = สุ่มเหมือนเดิม) และไม่ซ้ำข้อเดิมในรอบเดียวกัน (`raid:{id}:quizseen:{empId}`) 22 ข้อใหม่เป็นตัวอย่างทั่วไป **ต้องแก้เป็นเรื่องของบริษัทจริง**
- ⚠️ ทุกการแตะต้องอ่าน Redis เพิ่ม 1 ครั้ง ขณะที่ VM 2 vCPU เต็มที่ 300 คนอยู่แล้ว → ต้อง load test ซ้ำหลังทำ
- (ทำแล้ว ยกเว้นเสียง) งานที่แก้: `db/schema.sql` + migration + `seed.sql`, `services/shared` (config, keys, store: mget/sAdd/sMembers ทั้ง 2 adapter), attack-service, boss-service, raid-status-service, web (Play/Tv/Admin/BossStage/audio.ts), `infra/nginx/ar-raid`, tests (smoke + load)

## จุดที่ต่างจาก Blueprint (แก้แล้วใน infra/)
- Nginx `limit_req_zone $binary_remote_addr` ใช้ไม่ได้ เพราะทุก request มาจาก cloudflared (127.0.0.1) และพนักงานทั้งออฟฟิศอยู่หลัง NAT เดียวกัน จึงเปลี่ยนไปใช้ key เป็น `$http_authorization` (ต่อผู้ใช้) และใช้ `real_ip_header CF-Connecting-IP`
- `.env` ใช้ไฟล์เดียวที่ `/opt/ar-raid/.env` (chmod 600) แทนการแยกไฟล์ต่อ service
- ไฟล์ .mind/.glb cache แค่ 1 ชม. (ชื่อไฟล์ไม่มี hash) ส่วน JS/CSS ที่มี hash cache 7 วัน
- PM2 รันด้วย user `arraid` แทน root, attack-service รัน 2 instance ตาม Blueprint, raid-status ต้องมี instance เดียวเท่านั้น
- **ผู้เล่นเข้าด้วยการพิมพ์ชื่อ และไม่ถูกเก็บใน DB (v1.2, 19 ธ.ค.)** `POST /api/auth/join {name, deviceKey}` ชื่อ 2–30 ตัว (ไทย/อังกฤษ/ตัวเลข/ช่องว่าง/`. _ -`) **ห้ามซ้ำ** (ไม่สนตัวพิมพ์/ช่องว่างซ้ำ) จองไว้ใน Redis `player:name:{ชื่อ}` = `id:sha256(deviceKey)` นาน `PLAYER_NAME_TTL_HOURS` (ค่าเริ่มต้น 24) หลังเข้าครั้งล่าสุด เครื่องเดิม (deviceKey สุ่มเก็บใน localStorage) กลับมาใช้ชื่อเดิมได้ (id เดิม ดาเมจต่อกัน) เครื่องอื่นได้ 409 `name_taken` id ผู้เล่น = 1,000,000 + `INCR player:seq` (ไม่ชนกับ id ใน `employees`) ตาราง `employees` เหลือแค่ admin → **log ระหว่างเล่นยังเก็บลง PostgreSQL** โดยใส่ชื่อไว้ในแต่ละแถว (`player_name` ใน damage_logs / quiz_attempts / cheat_flags, ไม่มี FK ไปที่ employees) สรุปผลอ่านชื่อจาก log (ตัดสรุปตามแผนกออกแล้ว) token ผู้เล่นเก็บใน `sessionStorage` (รีเฟรชกลางเกมเล่นต่อได้ ปิดแท็บแล้วเปิดใหม่ต้องกดเข้าใหม่ ช่องเติมชื่อล่าสุดไว้ให้) `/api/auth/login` ใช้ได้เฉพาะ admin (รหัส + รหัสผ่าน scrypt) ไม่ต้อง import CSV พนักงานแล้ว (พนักงานปลอม E0001–E0300 ใน DB ยังอยู่ ลบด้วย `db:reset-game --fake-employees`)
- TV ต้องเปิดด้วย `/tv?key=<TV_DISPLAY_KEY>` (production บังคับให้ตั้ง และต้องยาว ≥ 16 ตัวอักษร)

---

## ไทม์ไลน์และ Phase: เป้าหมายเสร็จภายในวันที่ 19 ธ.ค. 2026 (1 วัน)

> แผนเดิมเป็นทีม 3 คน ใช้เวลา 5–6 สัปดาห์ (45–55 man-day) แผนนี้บีบให้เหลือ 1 วัน โดยเขียนโค้ดร่วมกับ AI
> สิ่งที่ทำไม่ได้ใน 1 วันถูกย้ายไป Phase 8 แล้ว ห้ามแอบตัด scope อื่นนอกจากที่เขียนไว้ตรงนั้น

| Phase | เวลา | งาน | Done เมื่อ |
|---|---|---|---|
| **P0 Setup** | 13:00–13:30 | สร้าง monorepo (npm workspaces), `services/shared`, ไฟล์ `.env.example`, `db/schema.sql` (employees, bosses, raids, quizzes, damage_logs), `seed.sql` | `npm install` ผ่าน, schema ครบ |
| **P1 Core Backend** | 13:30–15:00 | auth-service (รหัสพนักงาน → JWT), boss-service (บอส/HP/ควิซ/.mind), attack-service (Nonce, Cooldown, Damage Cap, ตรวจควิซ, `DECRBY`, `ZSET`, บันทึก log แบบ batch) | ยิง curl ครบ flow login → attack ได้ |
| **P2 Realtime + Admin API** | 15:00–16:00 | raid-status (WS/SSE + Redis Pub/Sub, ตัวนับเวลา, Victory), admin-service (CRUD บอส/ควิซ, start/stop, สรุปผล) | จอทีวี subscribe แล้ว HP ลดตามการโจมตี |
| **P3 Mobile WebAR** | 16:00–18:30 | หน้า `/play`: login, MindAR สแกนป้าย, บอส 3D (ใช้โมเดล placeholder), แตะรัว + เอฟเฟกต์, ควิซชาร์จ Critical/Ultimate | เล่นครบ flow บนมือถือผ่าน HTTPS ได้ |
| **P4 TV + Admin UI** | 18:30–19:30 | `/tv`: หลอดเลือด, เวลา, Top Damage, Victory; `/admin`: ฟอร์มบอส/ควิซ, ปุ่มเริ่ม/หยุด, สรุปผล | เปิดจอทีวีแล้ว Admin สั่งเริ่ม Raid ได้ |
| **P5 Infra** | 19:30–20:30 | Nginx config (rate limit 10r/s burst 15, WS), `ecosystem.config.cjs`, cloudflared, UFW, `setup-ubuntu.sh`, backup script + cron | `nginx -t` ผ่าน, `pm2 status` ขึ้นครบ 5 ตัว |
| **P6 Test** | 20:30–22:30 | load test 300 คนพร้อมกัน, ทดสอบกันโกง (bot/nonce ซ้ำ/ดาเมจปลอม), ทดสอบมือถือจริง iOS + Android, แก้บั๊ก | HP ไม่ติดลบ/ไม่ race, bot โดนบล็อก, ไม่มี error 5xx |
| **P7 Deploy** | 22:30–24:00 | ขึ้น Ubuntu VM จริง, ผูก DNS/Tunnel, ทดสอบ backup + restore, smoke test ผ่าน `raid.<domain>` | เล่นได้ผ่าน URL จริง, backup ถูกสร้าง |
| **P8 หลังวันนี้** | – | ~~SSO บริษัท~~ (ไม่ต้องแล้ว ผู้เล่นเข้าด้วยชื่อ), ปั้นโมเดลบอสจริง, ซ้อมหน้างาน (Wi-Fi โถงกลาง), ทดสอบมือถือรุ่นเก่า, ส่ง backup ไป off-site ด้วย rclone | ก่อนวันจัดงานจริง |
| **P9 ส่วนเพิ่ม v1.1** | – | ควิซ 30 ข้อ + เลือกสกิลก่อนชาร์จ (2–3 ชม.) → สกิล Overdrive/Rally (3–4 ชม.) → เสียงประกอบ (2–3 ชม. ต้องมีไฟล์เสียงก่อน) → load test + มือถือจริง + deploy (1–2 ชม.) รวมราว 1 วันทำงาน | smoke ผ่านครบ 4 สกิล, ดาเมจตรงกัน 3 แหล่ง, ไม่มี 5xx, เสียงเล่นได้ทั้ง iOS/Android |

### สิ่งที่ต้องมีก่อนเริ่มหรือระหว่างทำ
- Ubuntu 24.04 VM: ✅ มีแล้ว / สิทธิ์ SSH: ⏳ รอคุย ต้องมีก่อน P7
- โดเมนบน Cloudflare + token สำหรับสร้าง Tunnel: ⏳ ผู้ใช้กำลังสร้างให้ ต้องมีก่อน P7
- ~~รูปป้าย Trigger~~: ไม่จำเป็นแล้ว (โหมด "เรียกบอสออกมาสู้" ไม่ต้องสแกนป้าย) ถ้าอยากใช้โหมดสแกนป้าย AR ค่อยส่งรูปมาคอมไพล์เป็น `.mind`
- คำถามควิซเกี่ยวกับบริษัท (ระหว่างนี้ใช้ seed ตัวอย่างไปก่อน)
- มือถือ iOS และ Android อย่างละ 1 เครื่องขึ้นไป สำหรับ P6

### ความเสี่ยงที่อาจทำให้ไม่ทันวันนี้
- MindAR บน iOS Safari ติดปัญหาสิทธิ์เปิดกล้องหรือประสิทธิภาพ → แผนสำรอง: โหมดแตะตีบอสแบบไม่มี AR (ใช้ API เดิม)
- ยังไม่มี VM/โดเมน → แผนสำรอง: ใช้ Cloudflare Quick Tunnel ชี้มาที่เครื่อง dev เพื่อทดสอบ
- เครื่อง dev ไม่มี Redis/PostgreSQL → ทดสอบแบบหลาย instance ได้เฉพาะบน VM

### สถานะ (อัปเดตทุกครั้งที่จบแต่ละ Phase)
- [x] P0 Setup: `npm run db:init` ผ่านแล้วบน DB dev (192.168.100.99:5433, PG 17.6)
- [x] P1 Core Backend: auth / boss / attack
- [x] P2 Realtime + Admin API: `npm run dev` + `npm run test:smoke` ผ่าน 26/26
- [x] P3 Mobile WebAR: ทดสอบด้วย headless Chrome ในโหมดไม่ใช้กล้องผ่านแล้ว (login → ตี → ควิซ → สกิล ไม่มี console error) ✅ โหมด AR ผ่านโดเมนจริงภายใต้ CSP ทดสอบด้วย Chrome จำลอง iPhone 13 + กล้องปลอมแล้ว (เปิดกล้อง/วิดีโอ/canvas/HUD/ปุ่มสกิลปกติ ไม่มี error) ⚠️ **ยังไม่ได้ทดสอบจับป้ายด้วยกล้องจริงและ iOS Safari จริงบนมือถือ**
- [x] P4 TV + Admin UI: ทดสอบด้วย headless Chrome ผ่าน (TV อัปเดตสด, Admin เริ่ม/หยุด/สรุปผล/CSV)
- [x] P5 Infra: รัน setup บน toshiba-vm แล้ว (`nginx -t` ผ่าน, pm2 ของ arraid ขึ้นครบ 5 ตัว, bookshop/todo ยังปกติ, cron backup ติดตั้งแล้ว) ✅ รัน setup ซ้ำแล้ว (Referrer-Policy ขึ้น, Nginx cache mp3 1 ชม., บรรทัด LAN listen/`set_real_ip_from` ของ tunnel ถูกเก็บไว้เอง ไม่ต้องรัน `allow-tunnel-host.sh` ซ้ำ) ⚠️ Cloudflare edge ยังส่ง header cache เก่าของ mp3 (7 วัน) ถ้าเปลี่ยนไฟล์เสียงต้อง Purge Cache
- [~] P6 Test: smoke ผ่านบน VM (ผ่าน nginx :8080), load 300 คน 60 วินาทีบน VM: ~200–230 req/s, p50 ~0.9s, p95 ~2s, p99 ~4.5–5s, ไม่มี 5xx, ดาเมจตรงกัน 3 แหล่ง, bot ถูกจำกัด ~12 taps/s, ไม่มี restart → **CPU 2 vCPU เต็ม** (ตัวยิง load รันบน VM เดียวกันกินไป ~40%) ควรเพิ่มเป็น 4 vCPU ตาม Blueprint หรือยิง load จากเครื่องอื่นเพื่อวัดใหม่ ยังเหลือ: ทดสอบมือถือ iOS/Android จริง | **load test จากเครื่อง Dev ผ่านโดเมนจริง (19 ธ.ค.):** 300 คน 60 วินาที ได้เพียง 43–46 req/s, p50 ~5.5 s, p95 ~10–18 s, ไม่มี 5xx, ดาเมจตรงกัน 3 แหล่ง CPU ของ VM เต็ม 100% (softirq 39% + sys 29%) ทั้งที่ traffic แค่ ~120 packet/s → คอขวดคือ network stack ของ VM 2 vCPU ✅ **เปลี่ยนรอบส่งจาก 400 เป็น 1000 ms แล้ว (ตั้งผ่าน `TAP_SEND_EVERY_MS`) และ deploy แล้ว** ยิงซ้ำ: 73 req/s, p50 2.7 s, p95 4.8 s (เดิม 46 req/s, 5.8 s, 10.8 s), ดาเมจตรงกัน 3 แหล่ง ยังหนืดอยู่ในกรณีทุกคนแตะรัวพร้อมกัน ⏳ ต่อไป: เพิ่ม vCPU เป็น 4 (ผู้ดูแล hypervisor), ซ้อมจริง 50–100 คน
- **Production admin บน VM** = `RAIDADMIN` (ตั้งรหัสผ่านใหม่แล้ว 21 ธ.ค. ทั้งใน DB และ `/opt/ar-raid/.env`; `.env` ของ dev ยังเป็น `ADMIN001` ซึ่งถูกลบจาก DB แล้ว ใช้ล็อกอินไม่ได้ ปล่อยไว้ตั้งใจ เพราะ dev ใช้ DB ตัวเดียวกับ production) (รหัสอยู่ใน `/opt/ar-raid/.env` อ่านด้วย `ssh -t toshiba-vm sudo -u arraid cat /opt/ar-raid/.env`) และ `CORS_ORIGIN=https://ar-raid.ictsmart.co.th` (ตั้งแล้ว) ถ้าเปลี่ยนโดเมนต้องแก้ค่านี้ใน `/opt/ar-raid/.env` แล้ว `pm2 reload`
- [~] P7 Deploy: **ออนไลน์แล้วที่ https://ar-raid.ictsmart.co.th** (smoke ผ่านโดเมนจริง 19 ธ.ค.) เส้นทาง: Cloudflare → tunnel `ubuntu-server` ที่รันบนเครื่อง 192.168.100.100 (ใช้ร่วมกับ bingo/consent/toshiba-api) → `http://192.168.100.88:8080` Nginx ฟัง LAN IP ของ VM และ UFW รับ 8080 เฉพาะจาก .100 (ตั้งด้วย `sudo bash infra/allow-tunnel-host.sh <IP เครื่อง tunnel>`) ⚠️ **ห้ามติดตั้ง cloudflared บน VM .88 ด้วย token ของ tunnel นี้** เพราะ Cloudflare จะสุ่มส่งทราฟฟิกของ bingo/consent มาที่ VM จน 502 ⚠️ ถ้าเครื่อง .100 ดับ Raid จะเข้าจากข้างนอกไม่ได้ ที่เหลือ: ล้างข้อมูลทดสอบอีกรอบหลังซ้อม (ไม่ต้อง import พนักงานแล้ว) → ✅ backup/restore ทดสอบบน VM แล้ว (19 ธ.ค., จำนวนแถวตรงทุกตาราง)
- ✅ **ล้างข้อมูลทดสอบแล้ว (19 ธ.ค. 16:50)** สำรองก่อนที่ `/var/backups/ar-raid/raid_20261219_1648.backup` ลบ raids/logs ทั้งหมด (เลข raid เริ่มที่ 1 ใหม่), บอสทดสอบ 40 ตัว, พนักงานปลอม 300 คน, admin `ADMIN001` ของ dev และ Redis `raid:*` / `player:name:*` (เก็บ `player:seq` ไว้) DB เหลือ admin `RAIDADMIN`, บอส Deadline Dragon, ควิซ 30 ข้อ ⚠️ **ห้ามรัน `npm run db:init` / `test:smoke` / `test:load` ใส่ DB นี้อีก** (จะสร้าง ADMIN001 + บอสและ raid ทดสอบกลับมา) ถ้าจำเป็นต้องทดสอบ ให้ล้างซ้ำด้วยขั้นตอนเดียวกัน
- ✅ **โหมด "เรียกบอสออกมาสู้" (19 ธ.ค.)** ปุ่มหลักใน `/play` เปิดกล้องหลังเป็นฉากหลัง (getUserMedia + `<video>`) แล้ววาดบอสบน canvas โปร่งใสทับ บอสโผล่ทันทีไม่ต้องสแกนป้าย (บอสลอยกลางจอ ไม่ยึดกับพื้น) ผู้ใช้ลองบนมือถือแล้วใช้ได้ ยังมี "เล่นแบบไม่ใช้กล้อง" และลิงก์เล็ก "สแกนป้ายแบบ AR" (MindAR เดิม เผื่อมีป้ายจริง) → ป้าย trigger จริงไม่จำเป็นแล้ว
- ✅ **จอทีวีมี QR code** (19 ธ.ค.) หน้ารอ (QR ใหญ่) และมุมขวาล่างระหว่างต่อสู้ ชี้ไปที่ `location.origin + /play` (ไม่ฝังโดเมน) วาดเป็น SVG ด้วย `qrcode-generator` (MIT, ไม่มี dependency) ใน `web/src/Qr.tsx` ข้อความเปลี่ยนเป็น "สแกน QR หรือเข้า … แล้วพิมพ์ชื่อ"
- ⚠️ หลังล้างข้อมูล ผู้ใช้ทดสอบเพิ่ม มี raid #1–#2 ใน DB แล้ว → ล้างซ้ำก่อนวันงาน
- [ ] P8 หลังวันนี้
- [~] P9 ส่วนเพิ่ม v1.1: ✅ ควิซ 30 ข้อ (เลือกสกิลก่อนชาร์จ, ไม่ซ้ำข้อ) + ✅ สกิล 4 แบบ (Overdrive/Rally) ทำแล้ว ขึ้น VM แล้ว smoke ผ่านผ่านโดเมนจริง (บัฟใช้ร่วมกันข้าม attack-service 2 instance ได้) DB migration อยู่ใน `db/schema.sql` (รันซ้ำได้ ผ่าน `npm run db:init` แล้วบน DB ที่ใช้ร่วมกัน) ✅ เสียงประกอบ (`web/src/audio.ts`, ไฟล์ CC0 2.3 MB ใน `web/public/assets/audio/` ดู `LICENSE.md` จอทีวีเล่นเพลง `bgm-main` แล้วสลับเป็น `bgm-climax` เมื่อบอสเหลือ ≤ 30% หรือเวลา ≤ 60 วินาที มือถือมีเฉพาะเอฟเฟกต์ เพลงปิดเป็นค่าเริ่มต้น) ⏳ ยังเหลือ: **ฟังเสียงจริงแล้วเลือกเปลี่ยนเอฟเฟกต์ที่ไม่ถูกใจ** (เลือกจากชื่อและความยาว ยังไม่ได้ฟัง), **จอทีวีต้องแตะ "เปิดเสียง" ครั้งเดียว** (หรือเปิด Chrome kiosk ด้วย `--autoplay-policy=no-user-gesture-required`), **แก้ควิซ 22 ข้อใหม่เป็นเรื่องของบริษัทจริง**, ทดสอบมือถือจริง (ผู้ใช้ลองโหมดเรียกบอสบนมือถือแล้วใช้ได้), ปรับตัวเลขสกิลอีกรอบหลังซ้อม (ตั้งค่าเริ่มต้นแล้ว ดู Blueprint 5.9) ⚠️ load test 300 คนบน VM รอบหลังได้ 80–140 req/s (รอบก่อน ~227) แต่ทดลองปิดการอ่านบัฟแล้วก็ไม่ดีขึ้น → ตัวเลขบน VM นี้แกว่งมาก (ตัวยิงรันบน VM เดียวกัน) ต้องวัดจากเครื่องอื่น
