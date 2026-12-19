const STATUSES = [
  "Cho kiem tra",
  "Da xac nhan",
  "Nhan nham"
];

const MAX_JSON_BYTES = 3_000_000;
const MAX_JPEG_BYTES = 2_000_000;
const MAX_PNG_BYTES = 8_000_000;

function json(value, status = 200, extraHeaders = {}) {
  return Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function equal(a, b) {
  const encode = new TextEncoder();

  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", encode.encode(a)),
    crypto.subtle.digest("SHA-256", encode.encode(b))
  ]);

  const first = new Uint8Array(x);
  const second = new Uint8Array(y);

  let difference = 0;

  for (let i = 0; i < first.length; i++) {
    difference |= first[i] ^ second[i];
  }

  return difference === 0;
}

async function digest(value) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
async function tokenKey(request,env){
  const token=request.headers.get("Cookie")?.match(/(?:^|;\s*)gate=([a-f0-9-]{36})(?:;|$)/)?.[1];
  return token && env.SESSION_KEY ? digest(env.SESSION_KEY+":"+token) : null;
}
const utf8=new TextEncoder();
function base64(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes)))}
function bytes64(text){return Uint8Array.from(atob(text),c=>c.charCodeAt(0))}
async function verifier(password,salt){
  const key=await crypto.subtle.importKey("raw",utf8.encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:bytes64(salt),iterations:100000},key,256);
  return "p1:"+salt+":"+base64(bits);
}
async function verifyManager(password,secret){
  const check=secret.startsWith("p1:") ? await verifier(password,secret.split(":")[1]) : await digest(password);
  return equal(check,secret);
}
async function vaultKey(env){
  const key=env.MANAGER_VAULT_KEY;
  if(!key || !/^[a-f0-9]{64}$/i.test(key) || key===env.SESSION_KEY || key===env.ADMIN_PASSWORD)
    throw fail("Cần cấu hình MANAGER_VAULT_KEY riêng gồm 64 ký tự hex.",503);
  return crypto.subtle.importKey("raw",Uint8Array.from(key.match(/../g),s=>parseInt(s,16)),"AES-GCM",false,["encrypt","decrypt"]);
}
function cipher(username,iv){
  return {name:"AES-GCM",iv,additionalData:utf8.encode("GateGuard/manager/v1/"+username)};
}
async function prepareManager(env,username,password){
  if(typeof password!=="string"||password.length<12||password.length>128||!password.trim())
    throw fail("Mật khẩu cần từ 12 đến 128 ký tự.");
  if(await equal(password,env.ADMIN_PASSWORD))throw fail("Hãy chọn mật khẩu riêng cho admin phụ.");
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt(cipher(username,iv),await vaultKey(env),utf8.encode(password));
  const secret=await verifier(password,base64(crypto.getRandomValues(new Uint8Array(16))));
  return {secret,sealed:base64(iv)+"."+base64(encrypted)};
}
async function revealManager(env,account){
  if(!account.sealed_password)throw fail("Tài khoản cũ chưa có bản mã hóa. Hãy đổi mật khẩu để có thể xem lại.",409);
  const key=await vaultKey(env);
  const [iv,data]=account.sealed_password.split(".");
  try{
    const plain=await crypto.subtle.decrypt(cipher(account.username,bytes64(iv)),key,bytes64(data));
    return new TextDecoder().decode(plain);
  }catch{
    throw fail("Không mở được mật khẩu với khóa hiện tại. Kiểm tra khóa hoặc đặt lại mật khẩu.",409);
  }
}

async function identity(request,env){
  const token=await tokenKey(request,env);
  if(!token)return {role:"guest"};
  const row=await env.DB.prepare(`SELECT s.account,a.username,a.role,a.school,a.room,a.child
    FROM sessions s LEFT JOIN accounts a ON s.account=a.id WHERE s.token=? AND s.expires>?`)
    .bind(token,Date.now()).first();
  if(!row)return {role:"guest"};
  return row.account===null?{role:"admin",username:"admin"}:row;
}
async function isCamera(request, env, pathname) {
  if (
    pathname !== "/api/events" ||
    request.method !== "POST" ||
    !env.CAMERA_TOKEN
  ) {
    return false;
  }

  return equal(
    request.headers.get("Authorization") || "",
    `Bearer ${env.CAMERA_TOKEN}`
  );
}

function checkOrigin(request, url) {
  if (request.headers.get("Origin") !== url.origin) {
    throw fail("Nguồn yêu cầu không hợp lệ.", 403);
  }
}

async function readBytes(request, limit) {
  const length = Number(request.headers.get("Content-Length"));

  if (length > limit) {
    throw fail("Dữ liệu vượt quá kích thước cho phép.", 413);
  }

  const reader = request.body?.getReader();

  if (!reader) {
    throw fail("Thiếu dữ liệu yêu cầu.");
  }

  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) break;

    total += value.byteLength;

    if (total > limit) {
      await reader.cancel();
      throw fail("Dữ liệu vượt quá kích thước cho phép.", 413);
    }

    chunks.push(value);
  }

  const result = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return result;
}

async function readJSON(request, limit = MAX_JSON_BYTES) {
  const bytes = await readBytes(request, limit);

  let body;

  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch (_) {
    throw fail("Dữ liệu JSON không hợp lệ.");
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    throw fail("Nội dung yêu cầu không hợp lệ.");
  }

  const m=metadata.get(request);
  if(m){
    if(!m.school&&typeof body.school==="string")m.school=body.school.slice(0,120);
    for(const k of ["room","to","id","action"])if(["string","number"].includes(typeof body[k]))m[k]=String(body[k]).slice(0,60);
    if(body.revoke)m.action="Thu hồi #"+body.revoke;
    if(body.reassign)m.action="Phân quyền #"+body.reassign;
    if(body.student)m.id=body.student;
    if(body.username)m.action="Tạo "+body.username;
  }
  return body;
}

function eventID(value) {
  const id = String(value ?? "");

  if (!/^[1-9]\d*$/.test(id)) {
    throw fail("ID sự kiện không hợp lệ.");
  }

  return id;
}

function annotationKey(id) {
  return "annotations/" + id + ".png";
}

function getTime(value) {
  const time = value === undefined || value === ""
    ? new Date()
    : new Date(value);

  if (!Number.isFinite(time.getTime())) {
    throw fail("Thời gian không hợp lệ.");
  }

  return {
    time: time.toISOString(),
    day: new Date(time.getTime() + 7 * 3600000)
      .toISOString()
      .slice(0, 10)
  };
}

function getStatus(value, fallback = "Cho kiem tra") {
  const status = value === undefined ? fallback : value;

  if (!STATUSES.includes(status)) {
    throw fail("Trạng thái không hợp lệ.");
  }

  return status;
}

function eventSchool(value=""){
  if(typeof value!=="string" || value.length>150)throw fail("Tên trường không hợp lệ.");
  return value.normalize("NFC").trim().replace(/\s+/g," ");
}
function getKind(value) {
  const kind = String(value ?? "Nghi không đội mũ").trim();

  if (!kind || kind.length > 100) {
    throw fail("Loại sự kiện cần từ 1 đến 100 ký tự.");
  }

  return kind;
}

function getNote(value) {
  const note = String(value ?? "");

  if (note.length > 1000) {
    throw fail("Ghi chú tối đa 1.000 ký tự.");
  }

  return note;
}

function decodeJPEG(value) {
  if (typeof value !== "string") {
    throw fail("Ảnh cần là chuỗi JPEG dạng base64.");
  }

  let raw;

  try {
    raw = atob(value);
  } catch (_) {
    throw fail("Dữ liệu ảnh base64 không hợp lệ.");
  }

  if (
    raw.length < 3 ||
    raw.length > MAX_JPEG_BYTES ||
    raw.charCodeAt(0) !== 255 ||
    raw.charCodeAt(1) !== 216 ||
    raw.charCodeAt(2) !== 255
  ) {
    throw fail("Cần ảnh JPEG tối đa 2 MB.");
  }

  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

function validatePNG(bytes) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];

  if (
    bytes.length < 33 ||
    !signature.every((value, index) => bytes[index] === value)
  ) {
    throw fail("Ảnh PNG không hợp lệ.");
  }

  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength
  );

  // PNG bắt đầu bằng chunk IHDR dài 13 byte.
  if (
    view.getUint32(8) !== 13 ||
    bytes[12] !== 73 ||
    bytes[13] !== 72 ||
    bytes[14] !== 68 ||
    bytes[15] !== 82
  ) {
    throw fail("Thông tin ảnh PNG không hợp lệ.");
  }

  const width = view.getUint32(16);
  const height = view.getUint32(20);

  if (
    !width ||
    !height ||
    width > 16384 ||
    height > 16384 ||
    width * height > 40_000_000
  ) {
    throw fail("Kích thước ảnh PNG quá lớn hoặc không hợp lệ.");
  }
}

function csvCell(value) {
  let text = String(value ?? "");

  // Tránh để nội dung được hiểu thành công thức bảng tính.
  if (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) {
    text = "'" + text;
  }

  return '"' + text.replaceAll('"', '""') + '"';
}

async function requireEvent(env, id) {
  const event = await env.DB
    .prepare("SELECT * FROM events WHERE id=?")
    .bind(id)
    .first();

  if (!event) {
    throw fail("Không tìm thấy sự kiện.", 404);
  }

  return event;
}

const metadata=new WeakMap();
const labels={
 "class/archive":"Lưu trữ lớp","class/move":"Chuyển lớp",student:"Lưu học sinh","student/delete":"Xóa học sinh",
 violation:"Sửa lịch sử",events:"Thêm sự kiện",update:"Sửa sự kiện",status:"Đổi trạng thái",delete:"Xóa sự kiện",
 accounts:"Quản lý tài khoản",directory:"Thêm trường/lớp",restore:"Khôi phục",import:"Nhập danh sách",
 annotation:"Lưu đánh dấu","owner/manager-password":"Mật khẩu admin phụ",manage:"Quản lý"
};
async function manage(db,b,owner,school){
 const stmt=(sql,...args)=>db.prepare(sql).bind(...args);
 if(b.action==="backup"){
   const rows=await stmt("INSERT INTO roster_copy(batch,school,student,room,num,name,teacher,phone,email,avatar,cohort) SELECT ?,school,id,room,num,name,teacher,phone,email,avatar,cohort FROM students WHERE school=? AND deleted IS NULL RETURNING student",crypto.randomUUID(),school).all();
   if(!rows.results.length)throw fail("Trường chưa có học sinh.");
 }else if(b.action==="recover"){
   const rows=await stmt(`UPDATE students AS s SET (room,num,name,teacher,phone,email,avatar,cohort,deleted,oldnum)=
    (SELECT room,num,name,teacher,phone,email,avatar,cohort,NULL,NULL FROM roster_copy WHERE batch=? AND student=s.id AND school=?)
    WHERE school=? AND id IN (SELECT student FROM roster_copy WHERE batch=? AND school=?) RETURNING id`,b.batch,school,school,b.batch,school).all()
    .catch(()=>{throw fail("Không thể khôi phục. Kiểm tra số thứ tự trùng trong lớp.")});
   if(!rows.results.length)throw fail("Không có hồ sơ phù hợp.");
   return json({count:rows.results.length});
 }else if(b.action==="visibility" && owner){
   await stmt("INSERT OR REPLACE INTO visibility VALUES(?,?,?,?,?)",school,...["phone","email","avatar","history"].map(k=>b[k]===true?1:0)).run();
 }else if(b.action!=="read")throw fail("Không có quyền.",403);
 const copies=(await stmt("SELECT batch,at,count(*) n FROM roster_copy WHERE school=? GROUP BY batch,at ORDER BY at DESC,rowid DESC LIMIT 20",school).all()).results;
 const classes=(await stmt("SELECT room,cohort,count(*) n FROM students WHERE school=? AND deleted IS NULL GROUP BY room,cohort ORDER BY room",school).all()).results;
 const camera=await stmt("SELECT * FROM heartbeat WHERE school=?",school).first();
 const visibility=await stmt("SELECT * FROM visibility WHERE school=?",school).first();
 return json({copies,classes,camera,visibility});
}
export default {
 async fetch(request,env){
  const path=new URL(request.url).pathname.slice(5);
  const result=await app.fetch(request,env);
  const m=metadata.get(request);
  if(result.ok && request.method==="POST" && m?.actor && Object.hasOwn(labels,path) && !(path==="manage"&&m.action==="read")){
   const action=[labels[path],m.action,m.room,m.to,m.id].filter(Boolean).join(" · ");
   await env.DB.prepare("INSERT INTO activity(actor,school,action) VALUES(?,?,?)").bind(m.actor,m.school||"",action).run();
  }
  return result;
 }
};
const app={

  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    try {
      // ================= ĐĂNG NHẬP =================

      if (path === "/api/member" || path === "/api/login" || path === "/api/owner/login") {
        if (method !== "POST") {
          return json({error:"Chỉ hỗ trợ POST."}, 405);
        }

        checkOrigin(request, url);

        if (!env.ADMIN_PASSWORD || !env.SESSION_KEY) {
          return json(
            {error:"Chưa cấu hình ADMIN_PASSWORD hoặc SESSION_KEY."},
            503
          );
        }

        const body = await readJSON(request, 4096);

        const client=await digest(request.headers.get("CF-Connecting-IP")||"local");
        const now=Date.now();
        const rate=await env.DB.prepare("INSERT INTO attempts VALUES(?,?,1) ON CONFLICT(client) DO UPDATE SET n=CASE WHEN until_ms<=? THEN 1 ELSE n+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END RETURNING n").bind(client,now+300000,now,now).first();
        if(rate.n>6)throw fail("Quá nhiều lần thử. Vui lòng đợi 5 phút.",429);
        const member=path==="/api/member";
        const ownerLogin=path==="/api/owner/login";
        const username=String(body.username||"").trim().toLowerCase();
        const account=ownerLogin?null:await env.DB.prepare(
          member?"SELECT * FROM accounts WHERE username=? AND role IN ('teacher','guard','parent') AND school=?":"SELECT * FROM accounts WHERE username=? AND role='manager' AND school=?"
        ).bind(username,eventSchool(body.school)).first();
        const password=String(body.password||"");
        const valid=ownerLogin
          ? username==="admin" && await equal(password,env.ADMIN_PASSWORD)
          : account && (member?await equal(await digest(password),account.secret):await verifyManager(password,account.secret));
        if(!valid)return json({error:ownerLogin?"Kiểm tra mật khẩu admin chính.":
          "Kiểm tra tài khoản, mật khẩu và trường đã chọn."},401);
        if(env.SESSION_KEY.length<32) throw fail("SESSION_KEY quá ngắn.",503);
        await env.DB.prepare("DELETE FROM attempts WHERE client=? OR until_ms<=?").bind(client,now).run();
        const token=crypto.randomUUID();
        await env.DB.prepare("DELETE FROM sessions WHERE expires<=?").bind(Date.now()).run();
        const session=await env.DB.prepare("INSERT INTO sessions(token,account,expires) SELECT ?,?,? WHERE ? IS NULL OR EXISTS(SELECT 1 FROM accounts WHERE id=? AND secret=? AND school=?) RETURNING expires")
          .bind(await digest(env.SESSION_KEY+":"+token),account?.id??null,Date.now()+43200000,account?.id??null,account?.id??null,account?.secret??null,account?.school??null).first();
        if(!session)throw fail("Tài khoản đã thay đổi. Hãy đăng nhập lại.",401);
        return json({role:account?.role||"admin",username,school:account?.school,room:account?.room,child:account?.child},200,{
          "Set-Cookie":`gate=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200`
        });
      }

      if (path === "/api/logout") {
        if (method !== "POST") {
          return json({error:"Chỉ hỗ trợ POST."}, 405);
        }

        checkOrigin(request, url);
        const key=await tokenKey(request,env);
        if(key)await env.DB.prepare("DELETE FROM sessions WHERE token=?").bind(key).run();
        return json(
          {ok:true},
          200,
          {
            "Set-Cookie":
              "gate=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"
          }
        );
      }

      const user=path.startsWith("/api/")||path.startsWith("/images/")?await identity(request,env):{role:"guest"};
      const owner=user.role==="admin", guard=user.role==="guard";
      const manager=user.role==="manager" && Boolean(user.school);
      const admin=owner||manager;
      const allowed=school=>owner||(manager && school===user.school);
      function checkSchool(school){
        if(!allowed(school))throw fail("Bạn không có quyền quản lý trường này.",403);
      }
      const scope=manager?user.school:null;
      if(admin && method==="POST")metadata.set(request,{actor:user.username,school:scope});
      if(path==="/api/activity" && owner && method==="GET")return json((await env.DB.prepare("SELECT * FROM activity ORDER BY id DESC LIMIT 100").all()).results);
      if(path==="/api/heartbeat" && method==="POST"){
        if(!await isCamera(request,env,"/api/events"))throw fail("Thiếu quyền camera.",403);
        const school=eventSchool((await readJSON(request,1024)).school);
        await env.DB.prepare("INSERT INTO heartbeat(school,seen) SELECT ?,? WHERE EXISTS(SELECT 1 FROM directory WHERE school=?) ON CONFLICT(school) DO UPDATE SET seen=excluded.seen").bind(school,Date.now(),school).run();
        return json({ok:true});
      }
      if(path==="/api/manage" && method==="POST"){
        checkOrigin(request,url);
        const b=await readJSON(request,4096),school=eventSchool(b.school);
        checkSchool(school);
        return await manage(env.DB,b,owner,school);
      }
      if(path==="/api/accounts" && !owner)throw fail("Chỉ admin chính được quản lý tài khoản.",403);
      if(manager && path==="/api/export")checkSchool(url.searchParams.get("school"));
      if(path==="/api/me")return json({...user,admin});
      if(path==="/api/dashboard" && method==="GET"){
        const days=[7,30,90].includes(Number(url.searchParams.get("days")))?Number(url.searchParams.get("days")):7;
        const end=getTime().day, start=getTime(Date.now()-(days-1)*86400000).day;
        const groups=(await env.DB.prepare(`SELECT school,room,kind,time,event,date(time,'+7 hours') d,1 n
          FROM school_violations WHERE date(time,'+7 hours') BETWEEN ? AND ? ORDER BY datetime(time) DESC`).bind(start,end).all()).results;
        const schools=(await env.DB.prepare(`SELECT school FROM students WHERE deleted IS NULL
          UNION SELECT school FROM directory UNION SELECT school FROM events UNION SELECT school FROM school_violations ORDER BY school`).all()).results.map(r=>r.school);
        return json({start,end,groups,schools});
      }
      if(path==="/api/accounts" && method==="GET" && admin){
        return json((await env.DB.prepare("SELECT id,username,role,school,room,child,(SELECT code FROM student_codes WHERE student=accounts.child) childCode FROM accounts ORDER BY username").all()).results);
      }
      if(path==="/api/trash" && method==="GET" && admin){
        return json((await env.DB.prepare("SELECT id,name,school,room,oldnum num,cohort,deleted,(SELECT code FROM student_codes WHERE student=students.id) code FROM students WHERE deleted IS NOT NULL AND (? IS NULL OR school=?) ORDER BY deleted DESC").bind(scope,scope).all()).results);
      }
      // Public read-only directory. Writes remain behind the admin check.
      if(path==="/api/directory" && method==="GET"){
        return json((await env.DB.prepare("SELECT school,room FROM school_catalog ORDER BY school,room").all()).results);
      }
      if (path === "/api/students" && method === "GET") {
        const result = await env.DB.prepare("SELECT id,school,room,num,name,(SELECT code FROM student_codes WHERE student=students.id) code FROM students WHERE deleted IS NULL ORDER BY school,room,num").all();
        return json(result.results);
      }

      if (path === "/api/student" && method === "GET") {
        const id = eventID(Number(url.searchParams.get("id")));
        const student = await env.DB.prepare("SELECT id,school,room,num,name,teacher,phone,email,avatar,(SELECT code FROM student_codes WHERE student=students.id) code FROM students WHERE deleted IS NULL AND id=?").bind(id).first();
        if (!student) throw fail("Không tìm thấy học sinh.",404);
        const history = await env.DB.prepare(`
          SELECT v.id,v.event,v.incident_room,COALESCE(e.time,v.time) time,
                 COALESCE(e.kind,v.kind) kind,CASE WHEN ? OR e.school=? THEN COALESCE(e.note,v.note) ELSE v.note END note
          FROM violations v LEFT JOIN events e ON e.id=v.event
          WHERE v.student=? AND (v.event IS NULL OR e.status='Da xac nhan')
          ORDER BY time DESC,v.id DESC`).bind(owner?1:0,scope,id).all();
        const family=user.role==="parent" && user.child===student.id;
        const teacher=user.role==="teacher" && user.school===student.school && user.room===student.room;
        const policy=allowed(student.school)||teacher||family?null:await env.DB.prepare("SELECT * FROM visibility WHERE school=?").bind(student.school).first();
        if(policy)for(const k of ["phone","email","avatar"])if(!policy[k])student[k]=null;
        return json({student,restricted:policy?.history===0,history:policy?.history===0?[]:history.results});
      }

      const publicLog=path==="/api/events" || path==="/api/days";
      const guardRead=guard && (path==="/api/annotation" || path.startsWith("/images/"));
      if(method==="GET" && (path.startsWith("/images/")||path.startsWith("/api/")) && !publicLog && !admin && !guardRead){
        return json({error:"Không có quyền truy cập."},401);
      }
      const schoolFilter=url.searchParams.get("school");
      if (path.startsWith("/images/")) {
        if (method !== "GET") {
          return json({error:"Chỉ hỗ trợ GET."}, 405);
        }

        const name = path.slice("/images/".length);

        if (
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.jpg$/i
            .test(name)
        ) {
          return json({error:"Không tìm thấy ảnh."}, 404);
        }

        if((manager||guard) && !await env.DB.prepare("SELECT id FROM events WHERE image=? AND school=?").bind(name,user.school).first())
          throw fail("Ảnh không thuộc trường quản lý.",403);
        const object = await env.PHOTOS.get(name);

        if (!object) {
          return json({error:"Không tìm thấy ảnh."}, 404);
        }

        return new Response(object.body, {
          headers:{
            "Content-Type":"image/jpeg",
            "Cache-Control":"no-store",
            "X-Content-Type-Options":"nosniff"
          }
        });
      }

      // ================= FILE GIAO DIỆN =================

      if (!path.startsWith("/api/")) {
        return env.ASSETS.fetch(request);
      }

      // ================= ĐỌC SỰ KIỆN =================

      if (path === "/api/days" && method === "GET") {
        const sql="SELECT day,count(*) count FROM events "+(schoolFilter===null?"":"WHERE school=? ")+"GROUP BY day ORDER BY day DESC";
        const stmt=env.DB.prepare(sql);
        const result=await (schoolFilter===null?stmt:stmt.bind(schoolFilter)).all();
        return json(result.results || []);
      }

      if (
        (path === "/api/events" || path === "/api/export") &&
        method === "GET"
      ) {
        if (
          path === "/api/export" &&
          !admin
        ) {
          return json({error:"Vui lòng đăng nhập admin."}, 401);
        }

        const day = url.searchParams.get("day") || "";

        if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          throw fail("Ngày không hợp lệ.");
        }

        const args=[],conditions=[];
        if(day){conditions.push("day=?");args.push(day)}
        if(schoolFilter!==null){conditions.push("school=?");args.push(schoolFilter)}
        const columns=allowed(schoolFilter)||(guard&&schoolFilter===user.school)?"*":"id,school,day,time,kind,status";
        const statement=env.DB.prepare("SELECT "+columns+" FROM events "+
          (conditions.length?"WHERE "+conditions.join(" AND "):"")+"ORDER BY time DESC,id DESC");
        const result=await (args.length?statement.bind(...args):statement).all();
        const rows = result.results || [];

        if (path === "/api/events") {
          return json(rows);
        }

        const keys = [
          "id", "school", "time", "day", "kind", "note", "status"
        ];

        const csv = "\ufeff" + [
          keys.join(","),
          ...rows.map(row =>
            keys.map(key => csvCell(row[key])).join(",")
          )
        ].join("\r\n");

        return new Response(csv, {
          headers:{
            "Content-Type":"text/csv; charset=utf-8",
            "Content-Disposition":
              'attachment; filename="events.csv"',
            "Cache-Control":"no-store"
          }
        });
      }

      // ================= ẢNH ĐÁNH DẤU =================

      if (path === "/api/annotation") {
        if (method !== "GET" && method !== "POST") {
          return json(
            {error:"Chỉ hỗ trợ GET hoặc POST."},
            405
          );
        }

        // Kiểm tra quyền lưu ảnh.
        if (method === "POST") {
          if (!admin) {
            return json(
              {error:"Chỉ admin được lưu ảnh lên website."},
              401
            );
          }

          checkOrigin(request, url);

          if (
            request.headers.get("Content-Type") !== "image/png"
          ) {
            throw fail("Vui lòng gửi ảnh PNG.", 415);
          }
        }

        const id = eventID(url.searchParams.get("id"));
        const event = await requireEvent(env, id);
        if(manager)checkSchool(event.school);
        if(guard && event.school!==user.school)throw fail("Sai trường.",403);

        if (!event.image) {
          throw fail("Sự kiện này không có ảnh gốc.", 404);
        }

        const key = annotationKey(id);

        if (method === "GET") {
          const object = await env.PHOTOS.get(key);

          if (!object) {
            return json({error:"Chưa có ảnh đánh dấu."}, 404);
          }

          return new Response(object.body, {
            headers:{
              "Content-Type":"image/png",
              "Cache-Control":"no-store",
              "X-Content-Type-Options":"nosniff"
            }
          });
        }

        const bytes = await readBytes(request, MAX_PNG_BYTES);
        validatePNG(bytes);

        await env.PHOTOS.put(key, bytes, {
          httpMetadata:{
            contentType:"image/png"
          }
        });

        return json({ok:true});
      }

      // ================= PHÂN QUYỀN GHI DỮ LIỆU =================


      const camera = await isCamera(request, env, path);

      if (!admin && !camera) {
        return json({error:"Vui lòng đăng nhập admin."}, 401);
      }

      // Camera chỉ được thêm sự kiện bằng token.
      // Các thao tác từ trình duyệt phải cùng nguồn.
      if (method === "POST" && !camera) {
        checkOrigin(request, url);
      }

      // ================= THÊM SỰ KIỆN =================

      if (path === "/api/events" && method === "POST") {
        const body = await readJSON(request);

        const uuid = manager ? crypto.randomUUID() : (body.event_id || crypto.randomUUID());

        if (
          typeof uuid !== "string" ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
            .test(uuid)
        ) {
          throw fail("event_id cần là UUID hợp lệ.");
        }

        const old = await env.DB
          .prepare("SELECT id FROM events WHERE event_id=?")
          .bind(uuid)
          .first();

        if (old) {
          return json({
            id:old.id,
            duplicate:true
          });
        }

        const {time, day} = getTime(body.time);
        const kind = getKind(body.kind);
        const note = getNote(body.note);

        // Sự kiện do camera gửi luôn chờ kiểm tra.
        let schoolName=eventSchool(body.school);
        if(!camera)checkSchool(schoolName);
        if(camera && schoolName && !await env.DB.prepare("SELECT 1 FROM school_catalog WHERE school=?").bind(schoolName).first())schoolName="";
        const status = camera
          ? "Cho kiem tra"
          : getStatus(body.status);

        let image = "";

        if (body.image) {
          const bytes = decodeJPEG(body.image);

          image = uuid + ".jpg";

          await env.PHOTOS.put(image, bytes, {
            httpMetadata:{
              contentType:"image/jpeg"
            }
          });
        }

        await env.DB.prepare(
          "INSERT OR IGNORE INTO events " +
          "(event_id,time,day,kind,note,status,image,school) " +
          "VALUES(?,?,?,?,?,?,?,?)"
        ).bind(
          uuid,
          time,
          day,
          kind,
          note,
          status,
          image,schoolName
        ).run();

        const created = await env.DB
          .prepare("SELECT id FROM events WHERE event_id=?")
          .bind(uuid)
          .first();

        if (!created) {
          throw new Error("Không tạo được sự kiện.");
        }

        if(camera && schoolName)await env.DB.prepare("INSERT OR REPLACE INTO heartbeat VALUES(?,?,?)").bind(schoolName,Date.now(),Date.now()).run();
        return json({id:created.id}, 201);
      }

      // Những API dưới đây bắt buộc là admin.
      if (!admin) {
        return json(
          {error:"Thao tác này chỉ dành cho admin."},
          403
        );
      }

      if(path==="/api/directory" && method==="POST"){
        const b=await readJSON(request,4096);
        if(manager && b.type!=="room")throw fail("Chỉ admin chính được thêm trường.",403);
        const catalog=(await env.DB.prepare("SELECT DISTINCT school FROM school_catalog").all()).results;
        const name=eventSchool(b.school);
        if(!name)throw fail("Vui lòng nhập tên trường.");
        const found=catalog.find(r=>r.school.toLowerCase()===name.toLowerCase());
        const school=found?.school||name;
        checkSchool(school);
        const room=eventSchool(b.room).toUpperCase();
        if(b.type==="school"){
          if(found)throw fail("Trường đã có trong danh sách.",409);
          if(room)throw fail("Tên lớp không hợp lệ.");
        }else if(b.type==="room"){
          if(!found||!room||room.length>30)throw fail("Chọn trường và nhập tên lớp tối đa 30 ký tự.");
        }else throw fail("Thao tác không hợp lệ.");
        const row=await env.DB.prepare("INSERT OR IGNORE INTO directory(school,room) VALUES(?,?) RETURNING school,room").bind(school,room).first();
        if(!row)throw fail("Tên đã tồn tại trong danh sách.",409);
        return json(row,201);
      }
      if(path==="/api/owner/manager-password" && method==="POST"){
        if(!owner)throw fail("Chỉ admin chính được quản lý mật khẩu.",403);
        const b=await readJSON(request,4096);
        if(typeof b.ownerPassword!=="string" || !await equal(b.ownerPassword,env.ADMIN_PASSWORD))
          throw fail("Mật khẩu xác nhận của admin chính không đúng.",400);
        const account=await env.DB.prepare("SELECT id,username,sealed_password FROM accounts WHERE id=? AND role='manager'").bind(eventID(b.id)).first();
        if(!account)throw fail("Không tìm thấy admin phụ.",404);
        metadata.get(request).action=(b.action==="view"?"Xem":"Đổi")+" · "+account.username;
        if(b.action==="view")return json({password:await revealManager(env,account)});
        if(b.action!=="change")throw fail("Thao tác không hợp lệ.");
        const {secret,sealed}=await prepareManager(env,account.username,b.password);
        const updated=await env.DB.prepare("UPDATE accounts SET secret=?,sealed_password=? WHERE id=? AND role='manager' RETURNING id")
          .bind(secret,sealed,account.id).first();
        if(!updated)throw fail("Tài khoản không còn tồn tại.",404);
        return json({ok:true});
      }
      if(path==="/api/accounts" && method==="POST"){
        const b=await readJSON(request,4096);
        if(b.revoke){
          await env.DB.prepare("DELETE FROM accounts WHERE id=?").bind(eventID(b.revoke)).run();
          return json({ok:true});
        }
        if(b.role==="manager"){
          const school=eventSchool(b.school);
          if(!school || !await env.DB.prepare("SELECT 1 FROM school_catalog WHERE school=?").bind(school).first())
            throw fail("Hãy chọn trường đã có trong hệ thống.");
          if(b.reassign){
            const row=await env.DB.prepare("UPDATE accounts SET school=? WHERE id=? AND role='manager' RETURNING id").bind(school,eventID(b.reassign)).first();
            if(!row)throw fail("Không tìm thấy admin phụ.",404);
            await env.DB.prepare("DELETE FROM sessions WHERE account=?").bind(row.id).run();
            return json({ok:true});
          }
          const username=String(b.username||"").trim().toLowerCase();
          if(!/^[a-z0-9._-]{3,40}$/.test(username)||username==="admin")throw fail("Tên cần 3–40 ký tự không dấu và không trùng admin.");
          const password=b.password===undefined || b.password==="" ? crypto.randomUUID() : b.password;
          const {secret,sealed}=await prepareManager(env,username,password);
          const created=await env.DB.prepare("INSERT INTO accounts(username,secret,role,school,sealed_password) VALUES(?,?,'manager',?,?) ON CONFLICT(username) DO NOTHING RETURNING id")
            .bind(username,secret,school,sealed).first();
          if(!created)throw fail("Tên đăng nhập đã được dùng.",409);
          return json({username,password},201);
        }
        const name=String(b.username||"").toLowerCase().trim();
        if(!/^[a-z0-9._-]{3,40}$/.test(name)||name==="admin"||!["guard","teacher","parent"].includes(b.role))
          throw fail("Tên cần 3–40 ký tự không dấu và không trùng admin.");
        const s=await env.DB.prepare("SELECT * FROM students WHERE id=? AND deleted IS NULL").bind(eventID(b.target)).first();
        if(!s)throw fail("Vui lòng chọn lớp hoặc học sinh.");
        const password=crypto.randomUUID();
        const added=await env.DB.prepare("INSERT INTO accounts(username,secret,role,school,room,child) VALUES(?,?,?,?,?,?) ON CONFLICT(username) DO NOTHING RETURNING id")
          .bind(name,await digest(password),b.role==="guard"?"guard":b.role,s.school,b.role==="teacher"?s.room:null,b.role==="parent"?s.id:null).first();
        if(!added)throw fail("Tên tài khoản đã tồn tại.",409);
        return json({password});
      }
      if(path==="/api/restore" && method==="POST"){
        const b=await readJSON(request,4096);
        const n=Number(b.num);
        if(!Number.isInteger(n)||n<1||n>999)throw fail("Số thứ tự từ 1 đến 999.");
        const row=await env.DB.prepare("UPDATE OR IGNORE students SET deleted=NULL,num=? WHERE id=? AND deleted IS NOT NULL AND (? IS NULL OR school=?) RETURNING id").bind(n,eventID(b.id),scope,scope).first();
        if(!row)throw fail("Trùng số thứ tự hoặc đã khôi phục. Hãy kiểm tra và chọn số khác.",409);
        return json(row);
      }
      if(path==="/api/import" && method==="POST"){
        const {rows}=await readJSON(request,800000);
        if(!Array.isArray(rows)||!rows.length||rows.length>300)throw fail("Nhập 1–300 dòng mỗi lần.");
        const data=rows.map((row,i)=>{
          if(!Array.isArray(row)||row.length!==7)throw fail("Sai mẫu Excel.");
          const values=row.map(v=>String(v??"").normalize("NFC").trim().replace(/\s+/g," "));
          values[1]=values[1].toUpperCase();
          if(values.some(v=>v.length>150)||!values[0]||!values[1]||!values[3]||!/^0*[1-9]\d{0,2}$/.test(values[2])||
            (values[6]&&!/^[^@\s]+@[^@\s]+$/.test(values[6])))throw fail("Kiểm tra dòng "+(i+2)+" của bảng.");
          checkSchool(values[0]);
          values[2]=Number(values[2]);
          return values;
        });
        const inserted=await env.DB.prepare(`INSERT OR IGNORE INTO students(school,room,num,name,teacher,phone,email)
          SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),
          json_extract(value,'$[4]'),json_extract(value,'$[5]'),json_extract(value,'$[6]') FROM json_each(?) RETURNING id`)
          .bind(JSON.stringify(data)).all();
        return json({added:inserted.results.length});
      }
      if (["/api/class/archive","/api/class/move"].includes(path) && method === "POST") {
        const {school,room,ids,to,year,teacher}=await readJSON(request,64000);
        if(typeof school!=="string" || !school.trim() || typeof room!=="string" || !room.trim() ||
           !Array.isArray(ids) || !ids.length || !ids.every(id=>Number.isSafeInteger(id)&&id>0))
          throw fail("Chọn một trường và lớp có học sinh.");
        // Compare the full roster inside the update so a concurrent transfer cancels the operation.
        checkSchool(school);
        const moving=path.endsWith("/move");
        if(!Number.isInteger(year)||year<2000||year>2100)throw fail("Kiểm tra năm học.");
        if(moving && (!to?.trim()||to.length>40||typeof teacher!=="string"||teacher.length>100))throw fail("Kiểm tra lớp mới và giáo viên.");
        const expected=JSON.stringify(ids.sort((a,b)=>a-b));
        const result=await env.DB.prepare(`
          UPDATE students SET cohort=?,${moving?"room=?,teacher=?":"oldnum=num,num=-id,deleted=datetime('now')"}
          WHERE deleted IS NULL AND school=? AND room=?
          AND ?=(SELECT json_group_array(id) FROM (
            SELECT id FROM students WHERE deleted IS NULL AND school=? AND room=? ORDER BY id
          )) RETURNING id
        `).bind(year+"–"+(year+1),...(moving?[to.trim(),teacher.trim()]:[]),school,room,expected,school,room).all().catch(()=>{throw fail("Kiểm tra lớp đích và số thứ tự bị trùng.")});
        if(!result.results.length) throw fail("Danh sách đã thay đổi. Hãy tải lại lớp và kiểm tra trước khi tiếp tục.",409);
        return json({count:result.results.length});
      }

      if (path === "/api/student/delete" && method === "POST") {
        const b = await readJSON(request, 4096);
        checkSchool(b.school);
        // Match the displayed identity in case another admin edited the record.
        const deleted = await env.DB.prepare(
          "UPDATE students SET deleted=datetime('now'),oldnum=num,num=-id WHERE deleted IS NULL AND id=? AND name=? AND school=? AND room=? AND num=? RETURNING id"
        ).bind(eventID(b.id), b.name, b.school, b.room, b.num).first();
        if (!deleted) throw fail("Hồ sơ đã thay đổi hoặc đã bị xóa. Hãy mở lại danh sách.", 409);
        return json({ok:true});
      }

      if (path === "/api/student" && method === "POST") {
        const b = await readJSON(request,110000);
        const field = (key,optional=false) => {
          const value = typeof b[key]==="string" ? b[key].normalize("NFC").trim().replace(/\s+/g," ") : "";
          if ((!optional && !value) || value.length>150) throw fail("Kiểm tra thông tin học sinh.");
          return value;
        };
        const num=Number(b.num);
        if (!Number.isInteger(num)||num<1||num>999) throw fail("Số thứ tự từ 1 đến 999.");
        const fields=[field("school"),field("room").toUpperCase(),num,field("name"),field("teacher",true),field("phone",true),field("email",true)];
        checkSchool(fields[0]);
        if(b.avatar){
          if(typeof b.avatar!=="string"||b.avatar.length>90000)throw fail("Ảnh quá lớn.");
          decodeJPEG(b.avatar);
        }
        fields.push(b.avatar||null);
        try {
          const row = b.id
            ? await env.DB.prepare("UPDATE students SET school=?,room=?,num=?,name=?,teacher=?,phone=?,email=?,avatar=? WHERE deleted IS NULL AND id=? AND (? IS NULL OR school=?) RETURNING id").bind(...fields,eventID(b.id),scope,scope).first()
            : await env.DB.prepare("INSERT INTO students(school,room,num,name,teacher,phone,email,avatar) VALUES(?,?,?,?,?,?,?,?) RETURNING id").bind(...fields).first();
          if (!row) throw fail("Không tìm thấy học sinh.",404);
          return json(row);
        } catch(err) {
          if (/UNIQUE/i.test(err.message)) throw fail("Số thứ tự đã có trong lớp này.",409);
          throw err;
        }
      }

      if (path === "/api/violation" && method === "POST") {
        const b=await readJSON(request,16000);
        const id=eventID(b.student);
        const pupil=await env.DB.prepare("SELECT school FROM students WHERE id=? AND deleted IS NULL").bind(id).first();
        if(!pupil)throw fail("Không tìm thấy học sinh.",404);
        checkSchool(pupil.school);
        if(manager && b.event)checkSchool((await requireEvent(env,eventID(b.event))).school);
        if (b.remove) {
          const removed=await env.DB.prepare("DELETE FROM violations WHERE id=? AND student=? AND (? IS NULL OR (school=? AND EXISTS (SELECT 1 FROM students WHERE id=? AND school=?))) RETURNING id").bind(eventID(b.remove),id,scope,scope,id,scope).first();
          if(!removed)throw fail("Không thể gỡ vi phạm này.",403);
        } else if (b.event) {
          const row=await env.DB.prepare(`INSERT INTO violations(student,event,school)
            SELECT s.id,e.id,s.school FROM events e JOIN students s ON s.id=? WHERE e.id=? AND e.status='Da xac nhan'
            AND (e.school='' OR e.school=s.school) AND (? IS NULL OR (s.school=? AND e.school=?))
            ON CONFLICT(student,event) DO NOTHING RETURNING id`).bind(id,eventID(b.event),scope,scope,scope).first();
          if (!row) throw fail("Kiểm tra trường, trạng thái xác nhận hoặc liên kết trùng.",409);
          if(owner)await env.DB.prepare("UPDATE events SET school=(SELECT school FROM students WHERE id=?) WHERE id=? AND school=''").bind(id,eventID(b.event)).run();
        } else {
          if (!b.time || !b.kind?.trim?.()) throw fail("Cần thời gian và nội dung vi phạm.");
          const inserted=await env.DB.prepare("INSERT INTO violations(student,time,kind,note,school) SELECT id,?,?,?,school FROM students WHERE id=? AND deleted IS NULL AND (? IS NULL OR school=?) RETURNING id")
            .bind(getTime(b.time).time,getKind(b.kind),getNote(b.note),id,scope,scope).first();
          if(!inserted)throw fail("Không thể thêm vi phạm.",403);
        }
        return json({ok:true});
      }

      // ================= SỬA SỰ KIỆN =================

      if (path === "/api/update" && method === "POST") {
        const body = await readJSON(request, 16000);
        const id = eventID(body.id);

        const old = await requireEvent(env, id);

        const {time, day} = getTime(
          body.time === undefined ? old.time : body.time
        );

        const kind = getKind(
          body.kind === undefined ? old.kind : body.kind
        );

        const note = getNote(
          body.note === undefined ? old.note : body.note
        );

        const status = getStatus(body.status, old.status);
        const changedSchool=eventSchool(body.school??old.school);
        checkSchool(old.school);checkSchool(changedSchool);
        if(changedSchool!==old.school && await env.DB.prepare("SELECT 1 FROM violations WHERE event=? AND school<>? LIMIT 1").bind(id,changedSchool).first())
          throw fail("Hãy gỡ liên kết học sinh của trường cũ trước khi đổi trường.",409);

        const updated=await env.DB.prepare(
          "UPDATE events " +
          "SET time=?,day=?,kind=?,note=?,status=?,school=? " +
          "WHERE id=? AND school=? RETURNING id"
        ).bind(
          time,
          day,
          kind,
          note,
          status, changedSchool,
          id,old.school
        ).first();
        if(!updated)throw fail("Sự kiện đã thay đổi.",409);

        return json({ok:true});
      }

      // ================= ĐỔI TRẠNG THÁI =================

      if (path === "/api/status" && method === "POST") {
        const body = await readJSON(request, 4096);
        const id = eventID(body.id);

        checkSchool((await requireEvent(env, id)).school);

        if (!STATUSES.includes(body.status)) {
          throw fail("Trạng thái không hợp lệ.");
        }

        const updated=await env.DB.prepare("UPDATE events SET status=? WHERE id=? AND (? IS NULL OR school=?) RETURNING id")
          .bind(body.status,id,scope,scope).first();
        if(!updated)throw fail("Sự kiện đã thay đổi.",409);

        return json({ok:true});
      }

      // ================= XÓA SỰ KIỆN =================

      if (path === "/api/delete" && method === "POST") {
        const body = await readJSON(request, 4096);
        const id = eventID(body.id);
        const event = await requireEvent(env, id);
        if(manager)checkSchool(event.school);

        const removed=await env.DB.prepare("DELETE FROM events WHERE id=? AND school=? RETURNING id").bind(id,event.school).first();
        if(!removed)throw fail("Sự kiện đã thay đổi.",409);
        // Xóa bản đánh dấu nếu có.
        await env.PHOTOS.delete(annotationKey(id));

        // Xóa ảnh gốc nếu có.
        if (event.image) {
          await env.PHOTOS.delete(event.image);
        }



        return json({ok:true});
      }

      return json({error:"Không tìm thấy API."}, 404);
    } catch (error) {
      console.error(error);

      return json(
        {
          error:error.status
            ? error.message
            : "Không xử lý được yêu cầu. Kiểm tra cấu hình hoặc thử lại."
        },
        error.status || 500
      );
    }
  }
};
