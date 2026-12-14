  // ───────── PWA: registrar el service worker (instalar como app) ─────────
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  }

  // ───────── config ─────────
  const API_MOODLE   = "https://aula-cam.vercel.app/api/moodle";
  const API_GENERAR  = "https://aula-cam.vercel.app/api/generar";
  const API_ERRORES  = "https://aula-cam.vercel.app/api/errores";
  const API_ACTIVIDAD = "https://aula-cam.vercel.app/api/actividad";
  const API_CURADO_INFO = "https://aula-cam.vercel.app/api/curado-info";
  const API_AGENDA = "https://aula-cam.vercel.app/api/agenda";
  const API_RUTINA = "https://aula-cam.vercel.app/api/rutina";

  // modos de salida
  // Ruta de aprendizaje: los 4 pasos EN ORDEN (ids internos intactos; íconos SVG vectoriales limpios).
  const MODOS = [
    { id:"resumen", nombre:"Entiende el tema",         desc:"Una explicación clara, paso a paso.",       cta:"Preparar mi resumen", verbo:"Hacer resumen",  carga:"Armando tu resumen",   conteo:false },
    { id:"retos",   nombre:"Practica a tu ritmo",      desc:"Ejercicios con pistas, sin calificación.",  cta:"Empezar práctica",    verbo:"Crear práctica", carga:"Preparando ejercicios", conteo:true  },
    { id:"quiz",    nombre:"Comprueba lo aprendido",   desc:"Un quiz corto para revisar tu avance.",     cta:"Comenzar quiz",       verbo:"Crear quiz",     carga:"Armando tu quiz",      conteo:true  },
    { id:"examen",  nombre:"Prepárate para el examen", desc:"Preguntas similares a las de clase.",       cta:"Iniciar simulacro",   verbo:"Crear simulacro",carga:"Preparando preguntas", conteo:true  },
  ];
  const ICO_MODO = {
    resumen: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11a3 3 0 0 1 3 3v15a3 3 0 0 0-3-3H4z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H14v18a3 3 0 0 1 3-3h3z"/>',
    retos:   '<path d="M14.8 5.2 18.8 9.2M4.5 19.5l4.4-.9 9.4-9.4a2 2 0 0 0 0-2.8l-1.2-1.2a2 2 0 0 0-2.8 0L5 14.6z"/>',
    quiz:    '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 5-5.5"/>',
    examen:  '<path d="M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M9 9h6M9 13h6M9 17h4"/>',
  };
  function modoIcono(id, cls){
    return `<span class="${cls||"pmIco"}" data-modo="${id}" aria-hidden="true"><svg viewBox="0 0 24 24">${ICO_MODO[id]||ICO_MODO.resumen}</svg></span>`;
  }

  // almacenamiento seguro: localStorage si existe, si no, memoria
  const store = {
    mem:{},
    get(k){ try{ const v=localStorage.getItem(k); return v==null?null:JSON.parse(v);}catch(e){ return (k in this.mem)?this.mem[k]:null; } },
    set(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){ this.mem[k]=v; } },
    del(k){ try{ localStorage.removeItem(k);}catch(e){} delete this.mem[k]; }
  };

  const $ = (s)=>document.querySelector(s);
  let SESION = null;
  // ── Firma de sesion en TODA llamada a /api/ (2026-10-20) ──
  // Los endpoints del niño (agenda, actividad, errores, generar) ya no le creen al usuario_id del
  // body: exigen la firma que emite el servidor al iniciar sesion (ver herramientas/sesion.mjs).
  // Se agrega ACA, en un solo lugar, para que ninguna llamada —ni las que se agreguen despues—
  // salga sin ella. Si el servidor responde 401 con code "sesion" (firma vieja o ausente: p. ej.
  // la sesion guardada de ANTES de este cambio), se renueva la firma con el aula y se reintenta
  // UNA vez; el niño no ve nada. Si no se puede renovar, el flujo normal de sesion vencida decide.
  const _fetchOriginal = window.fetch.bind(window);
  // estos endpoints se autentican solos (token del aula, panel de padres, admin) o son publicos
  const API_SIN_FIRMA = /\/api\/(moodle|familia|curado-info|lab)\b/;
  function firmaSesion(){ return (SESION && SESION.sesion) || null; }
  let renovandoFirma=null;
  function renovarFirma(){
    if(!renovandoFirma) renovandoFirma=(async()=>{ try{ await refrescarMaterias(); } finally{ renovandoFirma=null; } })();
    return renovandoFirma;
  }
  window.fetch = async function(url, opts){
    const u = String((url && url.url) || url || "");
    const propia = /\/api\//.test(u) && (u.startsWith("/") || u.startsWith(location.origin) || u.startsWith("https://aula-cam.vercel.app"));
    if(!propia || API_SIN_FIRMA.test(u)) return _fetchOriginal(url, opts);
    const conFirma = ()=>{
      const o = { ...(opts||{}) }; const h = new Headers(o.headers||{});
      const f = firmaSesion(); if(f) h.set("x-chispa-sesion", f);
      o.headers = h; return _fetchOriginal(url, o);
    };
    let r = await conFirma();
    if(r.status===401 && SESION){
      let code=null; try{ code=(await r.clone().json()).code; }catch(_){}
      if(code==="sesion"){ const antes=firmaSesion(); await renovarFirma(); if(firmaSesion() && firmaSesion()!==antes) r = await conFirma(); }
    }
    return r;
  };
  let materiaSel = null;
  let lapsoMap = {};
  let temaSel = null;
  let lapsoSel = null;   // lapso activo en "Escoge un tema" (interior de materia)
  let wizPaso = 1;       // asistente del interior: 1 = tema · 2 = actividad · 3 = resultados
  let cantidad = 5;
  let modoSel = "retos";
  let MODO_LAB = false;   // true dentro del "cuarto de pruebas" (admin): no escribe nada, sin botones de generar
  let ultimoContexto = null;
  let fotos = [];          // fotos del cuaderno (apuntes), solo del momento
  const MAX_FOTOS = 5;
  let MIS_ERRORES = [];    // preguntas de quiz falladas (para "repasar mis errores")
  let PROGRESO = new Map();// clave norm(materia)+"|"+norm(tema) → {modos:Set, quizMejor:number|null}

  // (el arranque corre al FINAL del script, cuando todas las consts/funciones ya existen)

  // ───────── LOGIN ─────────
  // El campo vive dentro de un <form> (así el teclado del celu muestra "Ir" y Enter envía).
  // Hay que frenar el submit nativo o la página se recarga y se pierde todo.
  $("#lgForm") && $("#lgForm").addEventListener("submit", e=>{ e.preventDefault(); hacerLogin(); });
  $("#btnLogin").onclick = (e)=>{ if(e) e.preventDefault(); hacerLogin(); };
  $("#pass").addEventListener("keydown", e=>{ if(e.key==="Enter") hacerLogin(); });
  // ver/ocultar la clave: para un niño que la escribe mal, es la diferencia entre entrar o no
  $("#btnVerPass") && ($("#btnVerPass").onclick = ()=>{
    const i = $("#pass"), b = $("#btnVerPass");
    const ver = i.type === "password";
    i.type = ver ? "text" : "password";
    b.setAttribute("aria-pressed", String(ver));
    b.setAttribute("aria-label", ver ? "Ocultar contraseña" : "Mostrar contraseña");
  });

  // El error vive DEBAJO de la laptop, así que con el teclado abierto queda fuera de vista:
  // el niño toca "Entrar" y no ve pasar nada. Al mostrarlo, lo traemos a la pantalla.
  function loginError(html){
    const msg = $("#loginMsg");
    msg.innerHTML = html;
    try{ msg.scrollIntoView({block:"nearest", behavior:"smooth"}); }catch(_){}
  }
  async function hacerLogin(){
    const user = $("#user").value.trim();
    const pass = $("#pass").value;
    const msg = $("#loginMsg");
    if(!user || !pass){ loginError(errBox("Escribe tu usuario y tu clave.")); return; }
    const btn = $("#btnLogin");
    btn.disabled = true; const txt = btn.textContent; btn.textContent = "Entrando…";
    msg.innerHTML = "";
    try{
      const r = await fetch(API_MOODLE,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ username:user, password:pass })});
      const d = await r.json();
      if(d.error) throw new Error(d.error);
      // logueó bien, pero el admin aún no lo habilitó → pantalla "acceso en revisión"
      if(d.pendiente){
        tokenPendiente = d.token || null;
        nombrePendiente = (d.usuario && d.usuario.nombre) || user;
        $("#user").value=""; $("#pass").value="";
        verPendiente(nombrePendiente);
        return;
      }
      SESION = {
        id: (d.usuario && d.usuario.id!=null) ? d.usuario.id : ("u_"+user.toLowerCase()),
        nombre:(d.usuario&&d.usuario.nombre)||user, token:d.token, materias:d.materias||[],
        racha:(d.usuario&&d.usuario.racha)||0, fetched: Date.now(), sesion:d.sesion||null,
        usuario:user
      };
      store.set("sesion", SESION);
      $("#user").value=""; $("#pass").value="";
      entrarHome();
    }catch(e){
      const txtErr = /invalid|inválid|incorrect/i.test(String(e.message))
        ? "Usuario o clave incorrectos. Revisa e intenta de nuevo."
        : "No pudimos entrar. Revisa tu internet e intenta otra vez.";
      loginError(errBox(txtErr, String(e.message||e)));
    }finally{ btn.disabled=false; btn.textContent=txt; }
  }

  // ───────── HOME ─────────
  // tema visual (Automático / Claro / Oscuro)
  function aplicarTema(modo){
    const root=document.documentElement;
    if(modo==="light"||modo==="dark"){ root.dataset.theme=modo; store.set("tema", modo); }
    else { delete root.dataset.theme; store.del("tema"); }
    pintarBtnTema();
  }
  function temaVisualActual(){ const t=store.get("tema"); return (t==="light"||t==="dark")?t:"auto"; }
  function pintarBtnTema(){
    const b=$("#btnTema"); if(!b) return;
    const lbl={auto:"Automático",light:"Claro",dark:"Oscuro"}[temaVisualActual()];
    b.textContent=`Tema: ${lbl}`;
  }
  { const b=$("#btnTema"); if(b) b.onclick=()=>{ const o=["auto","light","dark"]; aplicarTema(o[(o.indexOf(temaVisualActual())+1)%o.length]); }; }
  function pintarRacha(){}
  function entrarHome(){
    $("#vLanding").classList.add("hidden");
    $("#vLogin").classList.add("hidden");
    $("#vPendiente").classList.add("hidden");
    $("#vHome").classList.remove("hidden");
    const wfam=$("#familiaWrap"); if(wfam) wfam.classList.remove("hidden");
    pintarAvisoAula();   // aula desconectada → aviso de reconectar
    pintarBtnAvisos();
    pintarBtnTema();
    pintarBtnRutina();
    // novedades del aula: cargar la foto del usuario (servidor) y luego detectar + repintar
    cargarAulaSnap().then(()=>{
      detectarNovedades();
      pintarNovedadesInicio();
      if(SESION && SESION.materias) gridMaterias(SESION.materias);
    });
    pintarMaterias();
    verMaterias();
    cargarErrores();
    cargarProgreso();
    cargarCuradoInfo(gradoDeSesion());   // qué temas tienen guía revisada
    cargarAgenda();                      // horario + tareas + notas para el escritorio
    cargarRutina();                      // modo rutina diaria (días libres / vacaciones)
    cargarMisionFamilia(true);           // misión que mandó un adulto desde el panel
    verTab("inicio");                    // el día arranca en el escritorio
    registrarApertura();                 // panel de padres: a qué hora usa la app
  }

  // ───────── pestañas (barra de navegación inferior) ─────────
  function verTab(id){
    estudioCerrar(); quizModo(null);
    if(id!=="agenda") document.body.classList.remove("ag-form-abierto");
    $("#tabInicio").classList.toggle("hidden", id!=="inicio");
    $("#tabMaterias").classList.toggle("hidden", id!=="materias");
    $("#tabAgenda").classList.toggle("hidden", id!=="agenda");
    $("#vHome").classList.toggle("home-v2-active", id==="inicio");
    document.body.classList.toggle("home-v2-page", id==="inicio");
    document.body.classList.toggle("materias-v2-page", id==="materias");
    document.body.classList.toggle("agenda-v2-page", id==="agenda");
    document.querySelectorAll("#navbar .navBtn").forEach(b=>b.setAttribute("aria-pressed", String(b.dataset.tab===id)));
    if(id==="inicio"){ pintarEscritorio(); cargarMisionFamilia(); }
    if(id==="materias" && $("#paneMaterias") && !$("#paneMaterias").classList.contains("hidden")) pintarMaterias();
    if(id==="agenda"){ pintarSemana(); pintarTareas(); pintarNotas(); pintarHorarioSemana(); }
    window.scrollTo({top:0});
  }
  document.querySelectorAll("#navbar .navBtn").forEach(b=>b.onclick=async()=>{ if(!(await puedeSalirDelQuiz())) return; verTab(b.dataset.tab); });

  // ───────── agenda: datos (horario + tareas en Supabase) ─────────
  let HORARIO=[], TAREAS=[], NOTAS=[], IA_ESTADO=null;
  // ★ 2026-11-12 (MEJORAS 21): sin internet la app muestra lo último guardado en el teléfono (agenda,
  //   notas, progreso y los resúmenes ya abiertos) con un aviso, en vez de quedar vacía. Marcar una
  //   tarea hecha o cambiarle la fecha sin conexión queda en cola y se envía al volver la señal.
  const COLA_OFFLINE=new Set(["tarea_hecha","tarea_fecha"]);
  async function apiAgenda(body){
    try{
      const r=await fetch(API_AGENDA,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...body, usuario_id:(SESION&&SESION.id)||null})});
      const d=await r.json().catch(()=>null);
      if(!r.ok || !d || d.ok===false) throw new Error((d&&d.error)||`HTTP ${r.status}`);
      return d;
    }catch(e){
      if(COLA_OFFLINE.has(body.accion)){ const c=store.get("agenda_cola")||[]; c.push(body); store.set("agenda_cola", c.slice(-50)); marcarSinConexion(true); return { ok:true, enCola:true }; }
      throw e;
    }
  }
  async function enviarColaAgenda(){
    const c=store.get("agenda_cola")||[]; if(!c.length) return;
    store.set("agenda_cola", []);
    for(const b of c){ try{ await apiAgenda(b); }catch(_){} }
  }
  function guardarCacheAgenda(){ if(SESION) store.set("agenda_cache", { uid:SESION.id, ts:Date.now(), horario:HORARIO, tareas:TAREAS, notas:NOTAS }); }
  async function cargarAgenda(){
    try{
      await enviarColaAgenda();
      const d=await apiAgenda({accion:"todo"}); HORARIO=d.horario||[]; TAREAS=d.tareas||[]; NOTAS=d.notas||[]; IA_ESTADO=d.ia||IA_ESTADO;
      guardarCacheAgenda(); marcarSinConexion(false);
    }catch(_){
      const c=store.get("agenda_cache");
      if(c && SESION && c.uid===SESION.id){ HORARIO=c.horario||[]; TAREAS=c.tareas||[]; NOTAS=c.notas||[]; marcarSinConexion(true, c.ts); }
      else { HORARIO=[]; TAREAS=[]; NOTAS=[]; marcarSinConexion(true); }
    }
    if(!$("#tabInicio").classList.contains("hidden")) pintarEscritorio();
  }
  function marcarSinConexion(sin, ts){
    let a=$("#avisoOffline");
    if(!sin){ if(a) a.remove(); return; }
    if(!a){ a=document.createElement("div"); a.id="avisoOffline"; a.className="avisoAula avisoOffline"; a.setAttribute("role","status"); const h=$("#vHome"); if(h) h.insertBefore(a, h.firstChild); }
    const cuando = ts ? ` (guardado ${new Date(ts).toLocaleDateString("es",{weekday:"long",day:"numeric",month:"short"})})` : "";
    a.innerHTML=`<span class="avisoAulaTx"><b>Sin conexión.</b> Ves lo último que se guardó en el teléfono${escapeHtml(cuando)}. Puedes repasar los resúmenes que ya abriste.</span>`;
  }
  window.addEventListener("online", ()=>{ if(SESION){ cargarAgenda(); cargarProgreso(); cargarRutina(); } });
  window.addEventListener("offline", ()=>{ if(SESION) marcarSinConexion(true, (store.get("agenda_cache")||{}).ts); });

  // fechas locales sin sorpresas de zona horaria
  const DIAS_NOM=["domingo","lunes","martes","miércoles","jueves","viernes","sábado"];
  // Abreviados para el encabezado del Inicio: "miércoles 15 de julio" era tan largo que se
  // montaba sobre la mano de Chispa. Sin acento: en la abreviatura no hace falta.
  // El MES también se abrevia: con el nombre completo, septiembre/noviembre/diciembre se
  // montan igual (medido: septiembre se pasa 40px a 360 y 4px hasta a 414).
  const DIAS_ABR=["Dom","Lun","Mar","Mie","Jue","Vie","Sab"];
  const MESES_ABR=["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
  const MESES=["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  function diasHasta(fecha){            // "YYYY-MM-DD" → días desde hoy (0=hoy, <0=vencida)
    if(!fecha || !/^\d{4}-\d{2}-\d{2}/.test(fecha)) return null;
    const [y,m,dd]=fecha.slice(0,10).split("-").map(Number);
    const a=new Date(y,m-1,dd); const b=new Date(); b.setHours(0,0,0,0);
    return Math.round((a-b)/86400000);
  }
  // Para TAREAS: una fecha pasada es un vencimiento ("venció").
  function fechaBonita(fecha){
    const n=diasHasta(fecha);
    if(n===null) return "";
    if(n===0) return "hoy";
    if(n===1) return "mañana";
    if(n<0) return "venció";
    const [y,m,dd]=fecha.slice(0,10).split("-").map(Number);
    return `${DIAS_NOM[new Date(y,m-1,dd).getDay()]} ${dd}`;
  }
  // Para NOTAS: son hechos que YA pasaron, no vencimientos. Usar fechaBonita acá hacía que un
  // examen de la semana pasada dijera "Venció", que no significa nada para una nota.
  function fechaNota(fecha){
    const n=diasHasta(fecha);
    if(n===null) return "Sin fecha";
    if(n===0) return "Hoy";
    if(n===-1) return "Ayer";
    const [y,m,dd]=fecha.slice(0,10).split("-").map(Number);
    return `${dd} ${MESES_ABR[m-1]}`;
  }

  // ───────── escritorio (pestaña Inicio) ─────────
  function proximoDiaEscolar(){          // → {dia:1..5, titulo}
    const hoy=new Date().getDay();       // 0=dom … 6=sáb
    if(hoy>=1 && hoy<=4) return {dia:hoy+1, titulo:"Mañana toca"};
    if(hoy===0) return {dia:1, titulo:"Mañana toca"};   // domingo → lunes
    return {dia:1, titulo:"El lunes toca"};              // viernes y sábado → lunes
  }
  // ───────── CHISPA 2.0 · INICIO (solo presentación de la pestaña Inicio) ─────────
  function homeMaterias(){ return (SESION&&Array.isArray(SESION.materias)) ? SESION.materias : []; }
  function homeEnergiaPct(){
    if((SESION&&SESION.plan==="gratis") || !IA_ESTADO || IA_ESTADO.ilimitado || !IA_ESTADO.limite) return null;
    return Math.max(0,Math.min(100,Math.round((IA_ESTADO.restante/IA_ESTADO.limite)*100)));
  }
  function homeTareaKey(t){
    return t&&t.id!=null?`id:${t.id}`:[t&&t.fecha,t&&t.materia,t&&t.tipo,t&&t.descripcion].map(x=>norm(x||"")).join("|");
  }
  // Cuántos pendientes entran en "Hoy" antes de mandar a la agenda. Con 2 se quedaba corto
  // ahora que la sección carga tres estados (vencida / hoy / sin fecha).
  const HOY_MAX = 4;
  // "Hoy" = TODO lo que el niño tiene encima ahora, en orden de urgencia:
  //   vencidas (lo más atrasado primero) → lo de hoy → lo que anotó sin fecha.
  // Antes esto devolvía SOLO diasHasta===0. Como "Lo que viene" toma únicamente diasHasta>0,
  // una tarea VENCIDA o SIN FECHA no aparecía en NINGUNA parte del Inicio: lo más urgente que
  // puede tener (algo que ya se le pasó) era justo lo que se escondía, y "Todo al día por ahora"
  // mentía. Los 4 casos posibles de diasHasta (<0, 0, >0, null) ahora están todos cubiertos:
  // los >0 en "Lo que viene", el resto acá.
  function homePendientesHoy(){
    const pend=TAREAS.filter(t=>!t.hecha);
    const dias=t=>diasHasta(t.fecha);
    const vencidas=pend.filter(t=>dias(t)!==null&&dias(t)<0)
      .sort((a,b)=>String(a.fecha).localeCompare(String(b.fecha)));   // la más atrasada primero
    const hoy=pend.filter(t=>dias(t)===0);
    const sinFecha=pend.filter(t=>dias(t)===null);                    // sin fecha o fecha ilegible
    return [...vencidas,...hoy,...sinFecha];
  }
  // Identidad visual centralizada de materias: color identificador + ícono SVG vectorial limpio.
  // El ORDEN importa: lo más específico primero (sociales antes que ciencias; ed. física antes que física).
  const ICO_MAT={
    sociales:   '<circle cx="12" cy="12" r="9"/><path d="M3.5 12h17M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    edfisica:   '<circle cx="12" cy="12" r="9"/><path d="M6.3 6.3c3 2.5 3 8.9 0 11.4M17.7 6.3c-3 2.5-3 8.9 0 11.4M3 12h18"/>',
    quimica:    '<path d="M9 3h6M10 3v5.5L5.2 17a2.5 2.5 0 0 0 2.2 3.8h9.2a2.5 2.5 0 0 0 2.2-3.8L14 8.5V3"/><path d="M8 15h8"/>',
    fisica:     '<circle cx="12" cy="12" r="2.2"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(35 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(-35 12 12)"/>',
    biologia:   '<path d="M6 19c2-7 7-12 13-13-1 6-5 11-12 13z"/><path d="M6 19c2.5-2.5 5.5-5 9-7"/>',
    ciencias:   '<path d="M12 3v4M5 10c0 5 3 8.5 7 11 4-2.5 7-6 7-11"/><circle cx="12" cy="10" r="3"/>',
    matematica: '<path d="M4.5 7h5M7 4.5v5M14.5 7h5M5 15l4 4M9 15l-4 4M14.5 15.5h5M14.5 18.5h5"/>',
    ingles:     '<path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/>',
    lenguaje:   '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11a3 3 0 0 1 3 3v15a3 3 0 0 0-3-3H4z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H14v18a3 3 0 0 1 3-3h3z"/>',
    informatica:'<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8 20h8M12 16.5V20M9 9.5l-2 1.5 2 1.5M15 9.5l2 1.5-2 1.5"/>',
    robotica:   '<rect x="5" y="7" width="14" height="11" rx="2.5"/><path d="M12 3v4M9 12h.01M15 12h.01M9.5 15h5M3 12h2M19 12h2"/>',
    musica:     '<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
    arte:       '<path d="M12 3a9 9 0 1 0 0 18 2.2 2.2 0 0 0 2-2.2c0-.6-.2-1.1-.5-1.5a1.5 1.5 0 0 1 1.2-2.3H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="8" cy="11" r="1"/><circle cx="11" cy="7.8" r="1"/><circle cx="15" cy="8.5" r="1"/>',
    religion:   '<path d="M12 4v16M7 9h10"/>',
    pensar:     '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.7.6 1 1.3 1 2.1h5c0-.8.3-1.5 1-2.1A6 6 0 0 0 12 3z"/>',
    general:    '<path d="M6 4h12a2 2 0 0 1 2 2v14l-8-4-8 4V6a2 2 0 0 1 2-2z"/>',
  };
  function homeMateriaVisual(nombre){
    const n=norm(limpiaNombreMateria(nombre||""));
    const visuales=[
      {key:"sociales",match:/social|historia|geograf|ciudadan/,color:"#3B82F6"},
      {key:"edfisica",match:/deporte|educaci[oó]n f[ií]sic|ed\.? ?f[ií]sic/,color:"#F43F5E"},
      {key:"quimica",match:/qu[ií]m/,color:"#10B981"},
      {key:"fisica",match:/f[ií]sic/,color:"#0D9488"},
      {key:"biologia",match:/biolog|ambient/,color:"#16A34A"},
      {key:"ciencias",match:/cienc|natural/,color:"#10B981"},
      {key:"matematica",match:/matem|l[oó]gic|algebra|álgebra/,color:"#5B4FE9"},
      {key:"ingles",match:/ingl|idioma|franc/,color:"#8B5CF6"},
      {key:"lenguaje",match:/lengua|castell|literat|comunic|lider/,color:"#EA580C"},
      {key:"informatica",match:/inform|comput|tecnolog|program|digital/,color:"#06B6D4"},
      {key:"robotica",match:/robot|electr[oó]n/,color:"#0EA5E9"},
      {key:"musica",match:/m[uú]sic/,color:"#EC4899"},
      {key:"arte",match:/est[eé]tic|arte|dibujo|pl[aá]st/,color:"#D946EF"},
      {key:"religion",match:/religi/,color:"#7C3AED"},
      {key:"pensar",match:/pensar|orient|metodolog|filos|acert|razon|convivencia/,color:"#D97706"}
    ];
    return visuales.find(v=>v.match.test(n))||{key:"general",color:"#5B4FE9"};
  }
  function svgMateria(key){
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICO_MAT[key]||ICO_MAT.general}</svg>`;
  }
  function homeMarcaMateria(nombre,clase){
    const v=homeMateriaVisual(nombre);
    return `<span class="${clase} h2SubjectVisual h2SubjectVisual--${v.key}" style="--subject:${v.color};--c:${v.color}">${svgMateria(v.key)}</span>`;
  }
  function homeIcono(tipo){
    const paths={
      racha:'<path d="M12 2c1 4-1 5-1 8 0 2 1 3 3 3 2 0 3-2 3-4 3 3 4 6 3 9-1 4-4 6-8 6s-8-3-8-8c0-4 3-7 6-10 0 3 1 5 3 5 2 0 3-3 2-9z"/>',
      energia:'<path d="m13 2-8 12h6l-1 8 9-13h-6z"/>',
      tarea:'<path d="M7 4h10a2 2 0 0 1 2 2v14H5V6a2 2 0 0 1 2-2z"/><path d="M9 4V2h6v2M8 10h8M8 14h5"/>',
      flecha:'<path d="M5 12h13M14 7l5 5-5 5"/>',
      chispa:'<path d="M12 3c.7 4.7 2.3 6.3 7 7-4.7.7-6.3 2.3-7 7-.7-4.7-2.3-6.3-7-7 4.7-.7 6.3-2.3 7-7z"/>',
      calendario:'<rect x="4" y="5.5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10.5h16"/>',
      nota:'<path d="M12 4 2.8 8.5 12 13l9.2-4.5z"/><path d="M6.5 10.8V15c0 1.7 2.5 3 5.5 3s5.5-1.3 5.5-3v-4.2"/>',
      familia:'<circle cx="9" cy="8" r="3.2"/><path d="M3 19.5a6 6 0 0 1 12 0"/><path d="M16.5 6.4a2.8 2.8 0 0 1 0 5.6M17 19.5a5 5 0 0 0-1.8-3.8"/>',
      novedad:'<path d="M12 3.5a5 5 0 0 0-5 5c0 4-1.8 4.8-1.8 6.8h13.6c0-2-1.8-2.8-1.8-6.8a5 5 0 0 0-5-5z"/><path d="M10.2 18.5a1.9 1.9 0 0 0 3.6 0"/>',
      refuerzo:'<path d="M12 19.5V6.5"/><path d="M6.5 12 12 6.5l5.5 5.5"/>',
      lapiz:'<path d="M14.8 5.2 18.8 9.2M4.5 19.5l4.4-.9 9.4-9.4a2 2 0 0 0 0-2.8l-1.2-1.2a2 2 0 0 0-2.8 0L5 14.6z"/>',
      papelera:'<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"/>',
      check:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',
      trofeo:'<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/>',
      compartir:'<path d="M12 3v12M8 7l4-4 4 4M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>',
      copiar:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
      persona:'<circle cx="12" cy="8" r="4"/><path d="M5.5 20a6.5 6.5 0 0 1 13 0"/>',
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[tipo]||paths.tarea}</svg>`;
  }
  // Nombre de materia en caso título ("CIENCIAS NATURALES" → "Ciencias Naturales"): evita las
  // MAYÚSCULAS gritonas en la Home (spec §4 voz calmada / §3 evitar caps sostenidas).
  function capMateria(s){
    // conectores en minúscula ("Proyecto de Aprendizaje", no "Proyecto De Aprendizaje")
    return String(s||"").toLowerCase().replace(/(^|[\s(¿"'\-/])([a-záéíóúñü])/g,(m,p,c)=>p+c.toUpperCase())
      .replace(/(?!^)\b(De|Del|La|Las|Los|El|Y|E|En|Para|Con)\b/g,w=>w.toLowerCase());
  }
  // Capitaliza solo la primera letra (para chips de fecha: "hoy"→"Hoy", "vie 16"→"Vie 16").
  function capPrimera(s){ s=String(s||""); return s?s.charAt(0).toUpperCase()+s.slice(1):s; }
  function pintarHomeEncabezado(){
    const primer=((SESION&&SESION.nombre)||"").trim().split(/\s+/)[0]||"";
    const h=new Date().getHours();
    $("#homeSaludo").innerHTML=primer?`¡Hola, <span class="h2Name">${escapeHtml(primer)}</span>!`:"¡Hola!";
    $("#homeDaypart").textContent=h<12?"Buenos días":(h<19?"Buenas tardes":"Buenas noches");
    const grado=gradoDeSesion();
    $("#homeGrade").textContent=grado||"";
    $("#homeGrade").classList.toggle("hidden",!grado);
  }
  function pintarHomeStats(){
    const box=$("#homeStats"); if(box){ box.classList.add("hidden"); box.innerHTML=""; }
  }
  // ("Continúa aprendiendo" del Inicio se retiró: continuar vive en Materias, con su protagonista.)
  // ★ 2026-11-12 (MEJORAS 14): una tarea vencida pregunta "¿La entregaste?": "Sí" la marca hecha;
  //   "Es para otro día" abre el calendario y la mueve. Antes las vencidas se acumulaban.
  function zonaVencida(t){
    const z=document.createElement("span"); z.className="tVencida";
    z.innerHTML=`<span>¿La entregaste?</span><button type="button" class="tvSi">Sí</button><button type="button" class="tvOtro">Es para otro día</button><input type="date" class="tvFecha" aria-label="Nueva fecha" tabindex="-1">`;
    z.onclick=(e)=>e.stopPropagation();
    z.querySelector(".tvSi").onclick=async()=>{
      t.hecha=true; pintarTareas(); pintarEscritorio();
      try{ await apiAgenda({accion:"tarea_hecha",id:t.id,hecha:true}); }catch(_){}
    };
    const inp=z.querySelector(".tvFecha");
    inp.value=fechaProximaClase(t.materia)||isoDe(enDias(1));
    z.querySelector(".tvOtro").onclick=()=>{ z.classList.add("is-fecha"); try{ inp.showPicker(); }catch(_){ inp.focus(); } };
    inp.onchange=async()=>{
      if(!inp.value) return;
      t.fecha=inp.value; pintarTareas(); pintarEscritorio();
      try{ await apiAgenda({accion:"tarea_fecha",id:t.id,fecha:t.fecha}); }catch(_){}
    };
    return z;
  }
  function homeFilaTarea(t){
    const n=diasHasta(t.fecha);
    const vencida=!t.hecha&&n!==null&&n<0;
    const row=document.createElement("div");
    row.className="h2TodayRow h2TodayRow--task"+(t.hecha?" is-done":"")+(vencida?" is-late":"");
    const materia=capMateria(limpiaNombreMateria(t.materia||""))||"General";
    const visual=homeMateriaVisual(materia); row.style.setProperty("--subject",visual.color);
    row.dataset.subjectKind=visual.key;
    // El estado SIEMPRE se dice: "Venció" / "Hoy" / "Mañana" / la fecha / "Sin fecha". Antes, una
    // tarea sin fecha no mostraba nada después de la materia y no había forma de saber por qué
    // estaba ahí.
    const cuando=n===null?"Sin fecha":capPrimera(fechaBonita(t.fecha));
    row.innerHTML=`${homeMarcaMateria(materia,"h2SubjectMark")}<span class="h2TodayText"><b>${escapeHtml(t.descripcion||TIPO_LABEL[t.tipo]||"Tarea")}</b><small>${escapeHtml(materia)} · <span class="h2TodayWhen${(vencida||n===0||n===1)?" is-urgente":""}">${escapeHtml(cuando)}</span></small></span><button class="h2TaskCheck" type="button" aria-label="${t.hecha?"Marcar como pendiente":"Marcar como completada"}"><span class="h2TaskBox">${t.hecha?homeIcono("check"):""}</span></button>`;
    row.querySelector(".h2TodayText").onclick=()=>row.classList.toggle("is-open");   // texto largo: tocar lo abre
    if(vencida) row.querySelector(".h2TodayText").appendChild(zonaVencida(t));
    row.querySelector(".h2TaskCheck").onclick=async()=>{
      t.hecha=!t.hecha; pintarTareas(); pintarEscritorio();
      try{ await apiAgenda({accion:"tarea_hecha",id:t.id,hecha:t.hecha}); }catch(_){}
    };
    return row;
  }
  function pintarHomeUpcoming(){
    const box=$("#homeUpcoming"); if(!box) return; box.innerHTML="";
    const visiblesHoy=new Set(homePendientesHoy().slice(0,HOY_MAX).map(homeTareaKey));
    const items=TAREAS.filter(t=>!t.hecha&&t.fecha&&!visiblesHoy.has(homeTareaKey(t))).map(t=>({t,n:diasHasta(t.fecha)}))
      .filter(x=>x.n!==null&&x.n>0).sort((a,b)=>a.n-b.n);
    // Sin entregas próximas no se dice nada: "Hoy" ya avisa que está todo al día y debajo sigue
    // el horario. La tarjeta "No tienes entregas próximas" que había antes, dentro de "Lo que
    // viene", solo repetía el vacío.
    box.classList.toggle("hidden",!items.length);
    if(!items.length) return;
    items.slice(0,2).forEach(({t})=>{
      const [y,m,d]=t.fecha.slice(0,10).split("-").map(Number);
      const card=document.createElement("button"), visual=homeMateriaVisual(t.materia||t.tipo||""); card.type="button"; card.className="h2UpcomingCard";
      card.style.setProperty("--subject",visual.color); card.dataset.subjectKind=visual.key;
      card.innerHTML=`<span class="h2DateTile"><small>${escapeHtml(MESES[m-1].slice(0,3))}</small><b>${d}</b></span>${homeMarcaMateria(t.materia||t.tipo||"","h2UpcomingMark")}<span class="h2UpcomingText"><b>${escapeHtml(t.descripcion||"Entrega")}</b><small>${escapeHtml(capMateria(limpiaNombreMateria(t.materia||""))||"General")} · ${escapeHtml(capPrimera(fechaBonita(t.fecha)))}</small></span>`;
      card.onclick=()=>verTab("agenda");
      box.appendChild(card);
    });
  }
  function pintarHomeProgreso(){
    const box=$("#homeProgress"); if(!box) return;
    // misma definición que Materias (progresoMateria), solo con los temas que hoy tiene el aula
    let total=0, dominados=0, peso=0;
    homeMaterias().forEach(m=>{ const p=progresoMateria(m); if(!p) return; total+=p.total; dominados+=p.dominado; peso+=p.pct*p.total/100; });
    const pct=total?Math.round(peso/total*100):0;
    const racha=Number((SESION&&SESION.racha)||0);
    box.innerHTML=`<div class="h2ProgressHead"><h2 id="homeProgresoTit">Tu progreso</h2><span>${total} temas en tu aula</span></div><div class="h3AcademicProgress"><div><b>${dominados}</b><small>temas dominados</small></div><div><b>${racha}</b><small>${racha===1?"día de racha":"días de racha"}</small></div><div><b>${pct}%</b><small>del recorrido</small></div></div><span class="h3AcademicBar"><i style="width:${pct}%"></i></span>`;
  }
  function pintarEscritorio(){
    const d=new Date();
    // "Mie · 15 Jul" — día y mes abreviados, punto central como separador, SIN "de".
    // El "de" costaba ~20px y dejaba el peor caso ("Dom · 28 de May.") entrando por 1px, que
    // se volvía -6px si las fuentes de Google no cargaban y entraba la del sistema. Así hay
    // 26px de aire (19px sin las fuentes de marca). (El CSS ya NO usa text-transform:
    // capitalize, que capitalizaba todo y ponía "De Julio").
    $("#fechaHoy").textContent=`${capPrimera(DIAS_NOM[d.getDay()])} ${d.getDate()} de ${MESES[d.getMonth()]}`;
    pintarHomeEncabezado();
    pintarRutinaInicio();
    pintarEnergiaIA();
    pintarHomeStats();
    cargarEfemerides().then(pintarEfemeride);
    pintarExamenBanner();
    pintarNovedadesInicio();
    pintarHorarioInicio();
    pintarTareasResumen();
    pintarHomeUpcoming();
    pintarNotasInicio();
    pintarHomeProgreso();
  }

  // "Un día como hoy": efeméride del día (archivo estático curado, cacheado offline por el SW).
  let EFEMERIDES=null;
  async function cargarEfemerides(){
    if(EFEMERIDES) return EFEMERIDES;
    try{ const r=await fetch("/un-dia-como-hoy.json"); EFEMERIDES=await r.json(); }
    catch(_){ EFEMERIDES={}; }
    return EFEMERIDES;
  }

  // Batería de "energía de IA": muestra cuánto del cupo diario de IA le queda al alumno.
  // Se oculta si es ilimitado (hijas/elegidos) o si no se conoce el presupuesto.
  function pintarEnergiaIA(){
    const box=$("#energiaIA"); if(!box) return;
    // cuenta gratis: no genera con IA → el medidor de energía no aplica
    if(SESION && SESION.plan==="gratis"){ box.classList.add("hidden"); box.innerHTML=""; return; }
    const e=IA_ESTADO;
    if(!e || e.ilimitado || !e.limite){ box.classList.add("hidden"); box.innerHTML=""; return; }
    const pct=Math.max(0, Math.min(100, Math.round((e.restante/e.limite)*100)));
    const nivel = pct<=0 ? "vacio" : pct<=20 ? "bajo" : pct<=50 ? "medio" : "alto";
    const estado = pct<=0 ? "agotada" : pct<=20 ? "poca" : pct<=50 ? "a mitad" : "con energía";
    const msg = pct<=0 ? "Se agotó por hoy. Mañana se recarga; mientras, puedes usar las guías revisadas."
      : pct<=20 ? "Te queda poca energía de IA por hoy" : "Energía de IA para practicar hoy";
    box.innerHTML=`<div class="enIn en-${nivel}"><div class="enIco">${homeIcono("energia")}</div>`+
      `<div class="enBody"><div class="enTop"><span class="enTit">Tu energía de IA</span><span class="enState">${estado}</span></div>`+
      `<div class="enMeter"><i style="width:${pct}%"></i></div><p class="enMsg">${msg}</p></div></div>`;
    box.classList.remove("hidden");
  }
  // "Un respiro" quedo con la efemeride como UNICO contenido (Sinapsis se retiro el 2026-09-10).
  // Solo 62 dias del año tienen efemeride: los otros 304 quedaria el titulo solo, sin nada debajo.
  // Por eso el guardian oculta la SECCION entera, no solo la tarjeta.
  function pintarEfemeride(){
    const box=$("#efemeride"); if(!box) return;
    const sec=$("#secRespiro");
    const verSeccion=(v)=>{ if(sec) sec.classList.toggle("hidden", !v); };
    const d=new Date();
    const key=String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
    const e=EFEMERIDES&&EFEMERIDES[key];
    if(!e||!e.texto){ box.classList.add("hidden"); box.innerHTML=""; verSeccion(false); return; }
    const anio=e.anio?`En ${escapeHtml(String(e.anio))}, `:"";
    // Chispa 2.0: tarjeta blanca + placa de ilustración. El emoji viene del DATO del día
    // (no es iconografía de UI), por eso se presenta dentro de una placa tintada.
    box.innerHTML=`<div class="h3MoreCard"><div class="h3Efe"><span class="h3EfeArt" aria-hidden="true">${homeIcono("chispa")}</span><span class="h3EfeTx"><small>Un día como hoy</small><p>${anio}${escapeHtml(e.texto)}</p></span></div></div>`;
    box.classList.remove("hidden");
    verSeccion(true);
  }
  // Misión principal de Inicio: resume una acción real (no copia el título de agenda).
  // Prioriza un examen, luego una entrega y por último una materia real de la sesión.
  // Un examen de HOY se oculta a partir de CORTE_MANANA (1 PM, hora del aparato):
  // pasada la mañana escolar se asume presentado y se pasa a mostrar el día siguiente.
  const CORTE_MANANA = 13; // hora local a partir de la cual un examen de hoy ya no se recuerda
  const ACCION_MODO={resumen:"Entender el tema",retos:"Practicar",quiz:"Hacer el quiz",examen:"Simular examen"};
  function temaDeMateria(m, nombreTema){ return temasPracticables(m).find(t=>norm(t.seccion)===norm(nombreTema||""))||null; }
  // el tema que están viendo AHORA en clase: el del material más reciente del aula (saltando los
  // que ya domina). Moodle no marca "tema actual"; la fecha del último archivo subido es la mejor pista.
  function temaRecienteDe(m){
    let mejor=null, mx=-1;
    temasPracticables(m).forEach(t=>{
      if(estadoTema(m.nombre, t.seccion).clave==="dominado") return;
      let ts=0; (t.modulos||[]).forEach(mod=>(mod.archivos||[]).forEach(f=>{ if((f.modificado||0)>ts) ts=f.modificado; }));
      if(ts>=mx){ mx=ts; mejor=t; }   // >= : a igual fecha gana el que va más abajo en el aula
    });
    return mejor;
  }
  // ★ 2026-11-12: examen = tipo "examen" O una tarea cuyo texto lo dice ("Evaluación de polígonos"
  //   anotada como tarea no activaba nada). Misma regla en familia.js.
  const RE_EXAMEN=/\b(ex[aá]men(es)?|evaluaci[oó]n(es)?|prueba|parcial|quiz)\b/i;
  function esExamen(t){ return !!t && (t.tipo==="examen" || RE_EXAMEN.test(String(t.descripcion||""))); }
  // El tema del aula que mejor coincide con un texto (descripción de un examen o de una nota):
  // palabras en común con el título del tema, sin las genéricas. Empate → el más reciente del aula.
  const PALABRAS_VACIAS=new Set(["tema","temas","examen","examenes","evaluacion","evaluaciones","prueba","parcial","quiz","de","del","la","las","el","los","y","en","con","para","por","una","uno","sobre","lapso","guia","clase","hoja","trabajo","ejercicios","pagina"]);
  function palabrasClave(txt){
    return [...new Set(norm(txt).normalize("NFD").replace(/[̀-ͯ]/g,"").split(/[^a-z0-9ñ]+/)
      .filter(w=>w.length>=4 && !PALABRAS_VACIAS.has(w)).map(w=>w.replace(/(es|s)$/,"")))];
  }
  function temaParaTexto(m, texto){
    const pc=palabrasClave(texto); if(!m || !pc.length) return null;
    let mejor=[], max=0;
    temasPracticables(m).forEach(t=>{
      const pt=palabrasClave(t.seccion);
      const n=pc.filter(w=>pt.some(x=>x===w || (w.length>=5 && (x.startsWith(w)||w.startsWith(x))))).length;
      if(n>max){ max=n; mejor=[t]; } else if(n && n===max) mejor.push(t);
    });
    if(!mejor.length) return null;
    if(mejor.length===1) return mejor[0];
    const rec=temaRecienteDe({ ...m, temas:(m.temas||[]).filter(t=>mejor.some(x=>x.seccion===t.seccion)) });
    return rec || mejor[0];
  }
  function homeMisionTema(){
    const materias=homeMaterias(); if(!materias.length) return null;
    const arma=(m,seccion,titulo,modo)=>{
      const s=modo?{modo}:pasoSugerido(m.nombre,seccion);
      return { materia:m, tema:seccion, modo:s.modo, titulo, accion:ACCION_MODO[s.modo]||"Practicar" };
    };
    // 1 · material nuevo que subió el profe
    for(const id of Object.keys(NOVEDADES)){
      const m=materias.find(x=>String(x.id)===String(id)); if(!m) continue;
      for(const it of NOVEDADES[id]){ const t=temaDeMateria(m,it.tema); if(t) return arma(m,t.seccion,mat=>`Hay material nuevo en ${mat}`); }
    }
    // 2 · el quiz más flojo (menos de 80%)
    let peor=null;
    PROGRESO.forEach((p,k)=>{
      if(!p || p.dominado || typeof p.quizMejor!=="number" || p.quizMejor>=.8) return;
      const i=k.indexOf("|"), m=materias.find(x=>norm(x.nombre)===k.slice(0,i)); if(!m) return;
      const t=temasPracticables(m).find(x=>norm(x.seccion)===k.slice(i+1)); if(!t) return;
      if(!peor || p.quizMejor<peor.v) peor={m,t,v:p.quizMejor};
    });
    if(peor) return arma(peor.m, peor.t.seccion, mat=>`Sube tu nota en ${mat}`, "quiz");
    // 3 · lo que toca el próximo día de clases
    const {dia,titulo}=proximoDiaEscolar();
    const cuando=titulo.replace(/\s*toca$/,"");   // "Mañana" / "El lunes"
    for(const h of HORARIO.filter(h=>h.dia===dia).sort((a,b)=>(a.orden||0)-(b.orden||0))){
      const m=materias.find(x=>norm(x.nombre)===norm(h.materia)); if(!m) continue;
      const t=temaRecienteDe(m); if(t) return arma(m,t.seccion,mat=>`${cuando} tienes ${mat}`);
    }
    // 4 · seguir donde iba (o arrancar por lo más reciente del aula)
    for(const m of materias){ const p=progresoMateria(m); if(p && p.tocados>0 && p.dominado<p.total){ const t=temaRecienteDe(m); if(t) return arma(m,t.seccion,mat=>`Sigue con ${mat}`); } }
    for(const m of materias){ const t=temaRecienteDe(m); if(t) return arma(m,t.seccion,mat=>`Empieza con ${mat}`); }
    return null;
  }
  // ★ 2026-11-12 (MEJORAS 20): misión que manda un adulto desde el panel de familia. Va ANTES que las
  //   automáticas (incluso que el examen). El adulto escribe el tema con sus palabras ("fracciones"):
  //   se busca el tema del aula que mejor coincide (temaParaTexto). Se cumple al estudiar esa materia
  //   (y ese tema, si se encontró): registrarActividad avisa al servidor y el panel la muestra cumplida.
  let MISION_FAMILIA=null, MISION_CARGADA=0;
  async function cargarMisionFamilia(forzar){
    if(!SESION || SESION.id==null || MODO_LAB) return;
    if(!forzar && Date.now()-MISION_CARGADA < 120000) return;
    MISION_CARGADA=Date.now();
    try{
      const r=await fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"mision_get",usuario_id:SESION.id})});
      const d=await r.json().catch(()=>null);
      const antes=MISION_FAMILIA&&MISION_FAMILIA.id, ahora=d&&d.mision&&d.mision.id;
      if(antes!==ahora) MISION_FAMILIA=(d&&d.mision)||null;   // misma misión: se conserva (ya tiene su tema resuelto)
      if(antes!==ahora && !$("#tabInicio").classList.contains("hidden")) pintarExamenBanner();
    }catch(_){}
  }
  function materiaParecida(nombre){
    const lista=homeMaterias();
    return materiaDeSesion(nombre) || lista.find(m=>norm(limpiaNombreMateria(m.nombre))===norm(limpiaNombreMateria(nombre||""))) || null;
  }
  function misionFamiliaResuelta(){
    const mf=MISION_FAMILIA; if(!mf) return null;
    const m=materiaParecida(mf.materia); if(!m) return null;
    const t=(mf.tema && temaParaTexto(m, mf.tema)) || null;
    const tt=t || temaRecienteDe(m);
    const modo=mf.modo || (tt ? pasoSugerido(m.nombre, tt.seccion).modo : "resumen");
    mf.resuelta={ materia:m.nombre, tema: t ? t.seccion : null };
    return { m, t:tt, modo };
  }
  function cumplirMisionFamilia(materia, tema){
    const mf=MISION_FAMILIA; if(!mf) return;
    if(!mf.resuelta) misionFamiliaResuelta();
    if(!mf.resuelta) return;
    if(norm(limpiaNombreMateria(materia||""))!==norm(limpiaNombreMateria(mf.resuelta.materia))) return;
    if(mf.resuelta.tema && norm(tema||"")!==norm(mf.resuelta.tema)) return;
    MISION_FAMILIA=null;
    try{ fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"mision_hecha",usuario_id:SESION.id,id:mf.id})}).catch(()=>{}); }catch(_){}
  }
  function pintarExamenBanner(){
    const box=$("#examenBanner"); if(!box) return; box.innerHTML="";
    const horaLocal=new Date().getHours();
    const examenes=TAREAS.filter(t=>esExamen(t) && !t.hecha && t.fecha)
      .map(t=>({t,n:diasHasta(t.fecha)}))
      .filter(x=>x.n!==null && x.n>=0 && x.n<=3 && (x.n>0 || horaLocal<CORTE_MANANA))
      .sort((a,b)=>a.n-b.n);
    // 2026-10-28: la misión ya no dice cosas genéricas ("Continúa avanzando con X · 1 de 3 temas"
    // ni "Revisa tu pendiente", que repetía la lista de Hoy de abajo). Ahora siempre propone UN tema
    // concreto y el botón la deja dentro de ese tema, con la actividad que le toca ya elegida.
    // Orden: examen cercano → material NUEVO que subió el profe → quiz flojo → lo que toca mañana
    // → seguir donde iba.
    const m=homeMisionTema();
    let titulo="Todo está tranquilo por ahora.";
    let texto="Elige una materia y practica lo que quieras.";
    let accionTexto="Ver materias";
    let accion=()=>verTab("materias");
    let materiaArte=null;
    let eyebrow="Tu misión de hoy";
    const mfr=misionFamiliaResuelta();

    if(mfr){
      const mf=MISION_FAMILIA, quien=mf.de || "Tu familia";
      eyebrow=`Misión de ${quien}`;
      titulo=`${capMateria(limpiaNombreMateria(mfr.m.nombre))}${mfr.t?": "+capFrase(mfr.t.seccion):""}`;
      texto=mf.nota || (mf.tema && !mf.resuelta.tema ? `Tema: ${mf.tema}` : "Te la mandaron desde el panel de familia.");
      accionTexto=ACCION_MODO[mfr.modo]||"Practicar";
      accion=()=>irAPractica(mfr.m.nombre, mfr.modo, mfr.t&&mfr.t.seccion);
      materiaArte=mfr.m.nombre;
    }else if(examenes.length){
      const min=examenes[0].n, dia=examenes.filter(x=>x.n===min);
      const cuando=min===0?"hoy":(min===1?"mañana":`en ${min} días`);
      const primera=dia[0].t, materia=capMateria(limpiaNombreMateria(primera.materia||""))||"tu materia";
      titulo=dia.length===1?`Prepárate para ${materia}`:`Prepárate para ${dia.length} exámenes`;
      texto=dia.length===1?`El examen es ${cuando}.`:`Los exámenes son ${cuando}.`;
      // entra DIRECTO al tema del examen (antes dejaba la lista de temas sin nada elegido).
      // Plan corto: con 2+ días, lo que le toque del camino (resumen → práctica); el día antes o el
      // mismo día, a comprobar (quiz si no lo hizo o salió flojo, si no simulacro).
      const mEx=materiaDeSesion(primera.materia);
      const tEx=mEx && (temaParaTexto(mEx, primera.descripcion) || temaRecienteDe(mEx));
      let modoEx="examen";
      if(tEx){
        const sug=pasoSugerido(mEx.nombre, tEx.seccion).modo;
        modoEx = min>=2 ? sug : ((sug==="resumen"||sug==="retos") ? "quiz" : sug);
        if(dia.length===1) texto=`El examen es ${cuando}. ${min>=2?"Hoy repasa":"Ponte a prueba en"}: ${capFrase(tEx.seccion)}.`;
      }
      accionTexto=ACCION_MODO[modoEx]||"Practicar";
      accion=()=>irAPractica(primera.materia, modoEx, tEx&&tEx.seccion);
      materiaArte=primera.materia;
    }else if(m){
      const tema=capFrase(m.tema), materia=capMateria(limpiaNombreMateria(m.materia.nombre));
      titulo=m.titulo(materia); texto=tema;
      accionTexto=m.accion;
      accion=()=>irAPractica(m.materia.nombre, m.modo, m.tema);
      materiaArte=m.materia.nombre;
    }

    const vArte = materiaArte ? homeMateriaVisual(materiaArte) : { key:"general", color:"var(--acc)" };
    const arte=`<span class="h2MissionArt" style="--c:${vArte.color}" aria-hidden="true">${svgMateria(vArte.key)}</span>`;
    const card=document.createElement("article"); card.className="h2Mission";
    card.style.setProperty("--subject", vArte.color);
    card.innerHTML=`<div class="h2MissionContent"><p class="h2MissionEyebrow">${escapeHtml(eyebrow)}</p><h2>${escapeHtml(titulo)}</h2><p>${escapeHtml(texto)}</p><button class="h2MissionAction" type="button">${escapeHtml(accionTexto)} ${homeIcono("flecha")}</button></div>${arte}`;
    card.querySelector(".h2MissionAction").onclick=accion;
    box.appendChild(card);
  }
  function pintarHorarioInicio(){
    const {dia,titulo}=proximoDiaEscolar();
    $("#horarioTit").textContent=titulo;
    const cont=$("#horarioChips"); cont.innerHTML="";
    const del=HORARIO.filter(h=>h.dia===dia).sort((a,b)=>(a.orden||0)-(b.orden||0));
    if(!del.length){
      const p=document.createElement("p"); p.className="h3MoreEmpty";
      p.textContent=HORARIO.length ? "No anotaste materias para ese día." : "Configura tu horario una sola vez y te diré qué toca cada día.";
      cont.appendChild(p);
      if(!HORARIO.length){
        const b=document.createElement("button"); b.type="button"; b.className="h2TextAction"; b.style.padding="8px 0";
        b.textContent="Configurar mi horario";
        b.onclick=()=>{ verTab("agenda"); abrirEditorHorario(); };
        cont.appendChild(b);
      }
      return;
    }
    // Chispa 2.0: las materias del día van como FILAS (mismo patrón que "Mi horario" de la Agenda),
    // no como chips. Materia del aula → fila-botón que lleva a practicar (chevron); propia → fila sin acción.
    // Desplegable: se ven 2, el resto tras el pie "Ver N más" (mismo colapsable que Tareas/Notas).
    const filas=del.map(h=>{
      const enAula=esMateriaAula(h.materia), v=homeMateriaVisual(h.materia);
      const row=document.createElement(enAula?"button":"div");
      row.className="hoRow"; if(enAula) row.type="button";
      row.style.setProperty("--subject",v.color);
      row.innerHTML=homeMarcaMateria(h.materia,"hoMark")+
        `<b>${escapeHtml(capMateria(limpiaNombreMateria(h.materia)))}</b>`+(enAula?CHEV:"");
      if(enAula) row.onclick=()=>irAPractica(h.materia);
      return row;
    });
    agColapsable(cont, filas, HOME_HORARIO_VISIBLES);
  }
  function pintarTareasResumen(){
    const cont=$("#tareasResumen"); cont.innerHTML="";
    const tareasHoy=homePendientesHoy();
    tareasHoy.slice(0,HOY_MAX).forEach(t=>cont.appendChild(homeFilaTarea(t)));
    const verAgenda=$("#btnVerAgenda"); if(verAgenda) verAgenda.classList.toggle("hidden",tareasHoy.length<=HOY_MAX);
    cont.classList.toggle("is-empty", !tareasHoy.length);   // vacío = fila ligera, no card grande (#4)
    if(!cont.children.length){
      const p=document.createElement("p"); p.className="h2Empty h2Empty--positive"; p.textContent="Todo al día por ahora.";
      cont.appendChild(p);
    }
  }
  // ir a practicar una materia (desde el horario o el aviso de examen)
  function materiaDeSesion(nombre){ return ((SESION&&SESION.materias)||[]).find(x=>norm(x.nombre)===norm(nombre||""))||null; }
  function irAPractica(nombreMateria, modo, tema){
    const m=materiaDeSesion(nombreMateria);
    verTab("materias");
    if(!m) return;
    abrirMateria(m);
    // con tema: directo a "¿Cómo quieres estudiar?" de ESE tema (sin buscarlo en la lista)
    const t=tema && temaDeMateria(m, tema);
    if(t){ temaSel=t.seccion; alSeleccionarTema(); if(modo) setModo(modo); mostrarPaso(2); }
    else if(modo) setModo(modo);
  }
  $("#btnVerAgenda").onclick=()=>verTab("agenda");
  $("#btnNuevaTareaHome").onclick=()=>{ verTab("agenda"); abrirFormTarea(); };

  // ───────── Agenda 2.0: tira de la semana ─────────
  // Orienta sin pedir nada: la semana de HOY (lunes a domingo), hoy en pastilla morada y un punto
  // en los días que tienen algo. No es un selector todavía — tocar un día lleva a sus tareas.
  const DIAS_SEM=["Lun","Mar","Mié","Jue","Vie","Sáb","Dom"];
  function pintarSemana(){
    const box=$("#agWeek"); if(!box) return; box.innerHTML="";
    const hoy=new Date(); hoy.setHours(0,0,0,0);
    const dow=(hoy.getDay()+6)%7;                       // 0=lunes … 6=domingo
    const lunes=new Date(hoy); lunes.setDate(hoy.getDate()-dow);
    for(let i=0;i<7;i++){
      const d=new Date(lunes); d.setDate(lunes.getDate()+i);
      const iso=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
      const conAlgo=TAREAS.some(t=>!t.hecha && t.fecha && t.fecha.slice(0,10)===iso);
      const b=document.createElement("button"); b.type="button";
      b.className="agDay"+(i===dow?" is-hoy":"")+(conAlgo?" has-algo":"");
      b.innerHTML=`<span class="agDayName">${DIAS_SEM[i]}</span><span class="agDayNum">${d.getDate()}</span><span class="agDot"></span>`;
      b.setAttribute("aria-label",`${DIAS_SEM[i]} ${d.getDate()}${conAlgo?" · tienes algo":""}`);
      b.onclick=()=>{ const l=$("#tareasList"); if(l) l.scrollIntoView({block:"center",behavior:"smooth"}); };
      box.appendChild(b);
    }
  }

  // ───────── tareas (pestaña Agenda) ─────────
  // Íconos SVG de línea del tipo de entrega (fuente única).
  const TIPO_ICO={
    tarea:  '<path d="M14.8 5.2 18.8 9.2M4.5 19.5l4.4-.9 9.4-9.4a2 2 0 0 0 0-2.8l-1.2-1.2a2 2 0 0 0-2.8 0L5 14.6z"/>',
    trabajo:'<path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
    examen: '<path d="M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M9 9h6M9 13h6M9 17h4"/>',
  };
  const TIPO_LABEL={tarea:"Tarea",trabajo:"Trabajo",examen:"Examen"};
  function tipoIcono(tipo,clase){
    return `<svg class="${clase||"agTipoImg"}" viewBox="0 0 24 24" aria-hidden="true">${TIPO_ICO[tipo]||TIPO_ICO.tarea}</svg>`;
  }
  function filaTarea(t){
    const n=diasHasta(t.fecha);
    const vencida=!t.hecha && n!==null && n<0;
    const urgente=!t.hecha && n!==null && n<=1;
    const div=document.createElement("div"); div.className="agTarea"+(t.hecha?" is-done":"");
    const materia=capMateria(limpiaNombreMateria(t.materia||""))||"General";
    const v=homeMateriaVisual(materia); div.style.setProperty("--subject",v.color);
    const cuando=t.fecha?capPrimera(fechaBonita(t.fecha)):"Sin fecha";
    div.innerHTML=`<span class="agTipo">${tipoIcono(t.tipo)}</span>`+
      `<span class="agTx"><b>${escapeHtml(t.descripcion||TIPO_LABEL[t.tipo]||"Tarea")}</b>`+
      `<small>${escapeHtml(materia)} · <i class="agCuando${(vencida||urgente)?" is-urgente":""}">${escapeHtml(cuando)}</i></small></span>`+
      `<button class="h2TaskCheck" type="button" aria-label="${t.hecha?"Marcar como pendiente":"Marcar como hecha"}"><span class="h2TaskBox">${t.hecha?homeIcono("check"):""}</span></button>`+
      `<button class="agBorrar" type="button" aria-label="Eliminar tarea">${homeIcono("papelera")}</button>`;
    div.querySelector(".agTx").onclick=()=>div.classList.toggle("is-open");   // texto largo: tocar lo abre
    if(vencida) div.querySelector(".agTx").appendChild(zonaVencida(t));
    div.querySelector(".h2TaskCheck").onclick=async()=>{
      t.hecha=!t.hecha; pintarTareas(); pintarEscritorio();
      try{ await apiAgenda({accion:"tarea_hecha", id:t.id, hecha:t.hecha}); }catch(_){}
    };
    div.querySelector(".agBorrar").onclick=async()=>{
      if(!(await preguntar("¿Eliminar esta tarea?", t.descripcion||TIPO_LABEL[t.tipo]||"Tarea", "Eliminar", "Cancelar"))) return;
      TAREAS=TAREAS.filter(x=>x!==t); pintarTareas(); pintarEscritorio();
      try{ await apiAgenda({accion:"tarea_borrar", id:t.id}); }catch(_){}
    };
    return div;
  }
  // Lista colapsable de la Agenda: los primeros `visibles` se ven, el resto queda tras un pie
  // "Ver N más" (el MISMO patrón del boletín del Inicio: una sola lista continua + pie al final,
  // nunca un botón en el medio). Con 20 tareas la tarjeta ya no se come la pantalla.
  function agColapsable(cont, filas, visibles, rotuloMas){
    filas.forEach((f,i)=>{ if(i>=visibles) f.classList.add("agExtra"); cont.appendChild(f); });
    const extra=filas.length-visibles;
    if(extra<=0) return;
    const t=document.createElement("button"); t.type="button"; t.className="nbToggle";
    const rot=()=>cont.classList.contains("ag-todo")?"Ver menos":(rotuloMas||`Ver ${extra} más`);
    t.innerHTML=`<span></span><svg class="nbChev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>`;
    const set=()=>t.querySelector("span").textContent=rot();
    set();
    t.onclick=()=>{ cont.classList.toggle("ag-todo"); set(); };
    cont.appendChild(t);
  }
  const AG_TAREAS_VISIBLES=4, AG_NOTAS_VISIBLES=3, HOME_HORARIO_VISIBLES=2;
  function pintarTareas(){
    guardarCacheAgenda();
    const cont=$("#tareasList"); if(!cont) return; cont.innerHTML=""; cont.classList.remove("ag-todo");
    if(!TAREAS.length){
      cont.innerHTML=`<p class="h2Empty">Anota aquí lo que te manden: tareas, trabajos y fechas de exámenes. Te lo recordamos en Inicio.</p>`;
      return;
    }
    // pendientes primero; las hechas SIEMPRE quedan tras el pie (son historial, no urgencia)
    const pend=TAREAS.filter(t=>!t.hecha), listas=TAREAS.filter(t=>t.hecha);
    const filas=pend.map(t=>filaTarea(t));
    if(listas.length){
      const h=document.createElement("p"); h.className="agHechasTit"; h.textContent=`Hechas (${listas.length})`;
      filas.push(h, ...listas.slice(0,10).map(t=>filaTarea(t)));
    }
    agColapsable(cont, filas, Math.min(AG_TAREAS_VISIBLES, Math.max(pend.length,1)));
    // 3+ vencidas: limpiarlas de un toque (MEJORAS 14)
    const venc=pend.filter(t=>{ const n=diasHasta(t.fecha); return n!==null && n<0; });
    if(venc.length>=3){
      const bar=document.createElement("div"); bar.className="agVencBar";
      bar.innerHTML=`<span>Tienes ${venc.length} tareas vencidas</span><button type="button">Marcar todas como entregadas</button>`;
      bar.querySelector("button").onclick=async()=>{
        venc.forEach(t=>t.hecha=true); pintarTareas(); pintarEscritorio();
        for(const t of venc){ try{ await apiAgenda({accion:"tarea_hecha",id:t.id,hecha:true}); }catch(_){} }
      };
      cont.insertBefore(bar, cont.firstChild);
    }
  }
  let tipoSel="tarea", tMatSel="";
  // La fecha arranca en HOY (antes quedaba vacía). Una tarea sin fecha no salía en ninguna parte
  // del Inicio, así que el niño la anotaba y desaparecía. Sigue siendo opcional: si no sabe
  // cuándo es, borra el campo y la tarea cae en el grupo "Sin fecha" de "Hoy" — visible igual.
  function hoyISO(){
    const d=new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }
  // ★ 2026-11-12 (MEJORAS 13): anotar con menos pasos. La fecha ya no sale en "hoy" (casi nunca es
  //   para hoy): sale en el próximo día de clases y, al elegir materia, en su PRÓXIMA CLASE según el
  //   horario. Atajos "Mañana" / "Próxima clase" / "Otra fecha". La descripción es obligatoria (una
  //   tarea sin texto no dice nada) y el formulario se trae a la vista entero.
  function isoDe(d){ return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
  function enDias(n){ const d=new Date(); d.setHours(12,0,0,0); d.setDate(d.getDate()+n); return d; }
  function fechaProximaClase(materia){
    const tiene=(dow)=>HORARIO.some(h=>h.dia===dow && (!materia || norm(h.materia)===norm(materia) || norm(limpiaNombreMateria(h.materia))===norm(limpiaNombreMateria(materia))));
    for(let k=1;k<=14;k++){ const d=enDias(k), dow=d.getDay(); if(dow>=1 && dow<=5 && (!materia || tiene(dow))) return isoDe(d); }
    return null;
  }
  let fechaTocada=false;
  function pintarAtajosFecha(){
    const cont=$("#tAtajos"); if(!cont) return;
    const manana=isoDe(enDias(1)), prox=fechaProximaClase(tMatSel||null), actual=$("#tFecha").value;
    const ops=[{k:"manana",t:"Mañana",f:manana}];
    if(prox && prox!==manana) ops.push({k:"prox",t:tMatSel?"Próxima clase":"Próximo día de clases",f:prox});
    ops.push({k:"otra",t:"Otra fecha",f:null});
    cont.innerHTML=ops.map(o=>`<button type="button" class="chip" data-k="${o.k}" aria-pressed="${o.f?String(o.f===actual):String(!ops.some(x=>x.f===actual))}">${escapeHtml(o.t)}${o.f&&o.k==="prox"?` <small>${escapeHtml(fechaBonita(o.f))}</small>`:""}</button>`).join("");
    cont.querySelectorAll(".chip").forEach(b=>b.onclick=()=>{
      const o=ops.find(x=>x.k===b.dataset.k); fechaTocada=true;
      if(o.f){ $("#tFecha").value=o.f; pintarAtajosFecha(); }
      else{ const i=$("#tFecha"); try{ i.showPicker(); }catch(_){ i.focus(); } }
    });
  }
  function abrirFormTarea(){
    $("#formTarea").classList.remove("hidden");
    document.body.classList.add("ag-form-abierto");
    fechaTocada=false;
    $("#tDesc").value=""; $("#tFecha").value=fechaProximaClase(null)||isoDe(enDias(1)); tipoSel="tarea"; tipoTocado=false; tMatSel=""; $("#tMsg").innerHTML="";
    montarSelectorMateria($("#tMaterias"), ()=>tMatSel, v=>{
      tMatSel=v;
      if(!fechaTocada){ const f=fechaProximaClase(v); if(f) $("#tFecha").value=f; }   // su próxima clase
      pintarAtajosFecha();
    });
    document.querySelectorAll("#tTipos .chip").forEach(c=>c.setAttribute("aria-pressed", String(c.dataset.tipo==="tarea")));
    pintarAtajosFecha();
    try{ $("#formTarea").scrollIntoView({block:"start"}); }catch(_){}   // directo: el Guardar debe quedar a la vista
    setTimeout(()=>$("#tDesc").focus({preventScroll:true}), 250);
  }
  function cerrarFormTarea(){ $("#formTarea").classList.add("hidden"); document.body.classList.remove("ag-form-abierto"); }
  $("#tFecha").addEventListener("change",()=>{ fechaTocada=true; pintarAtajosFecha(); });
  // dos entradas al mismo formulario: el + flotante del encabezado y el "Anotar" de la tarjeta
  // al escribir "examen", "evaluación", "prueba"… el tipo pasa solo a Examen (si no lo cambió a mano)
  let tipoTocado=false;
  $("#tDesc").addEventListener("input",()=>{
    if(tipoTocado) return;
    const t=RE_EXAMEN.test($("#tDesc").value) ? "examen" : "tarea";
    if(t!==tipoSel){ tipoSel=t; document.querySelectorAll("#tTipos .chip").forEach(c=>c.setAttribute("aria-pressed", String(c.dataset.tipo===t))); }
  });
  $("#btnNuevaTarea2").onclick=abrirFormTarea;
  $("#btnCancelarTarea").onclick=cerrarFormTarea;
  document.querySelectorAll("#tTipos .chip").forEach(b=>{
    b.onclick=()=>{ tipoSel=b.dataset.tipo; tipoTocado=true;
      document.querySelectorAll("#tTipos .chip").forEach(c=>c.setAttribute("aria-pressed", String(c===b))); };
  });
  $("#btnGuardarTarea").onclick=async()=>{
    const desc=$("#tDesc").value.trim();
    if(!desc){ $("#tMsg").innerHTML=`<p class="wVacio" style="color:var(--bad)">Escribe qué te mandaron (por ejemplo: "página 42, ejercicios 1 al 5").</p>`; $("#tDesc").focus(); return; }
    const btn=$("#btnGuardarTarea"); btn.disabled=true; $("#tMsg").innerHTML="";
    try{
      const d=await apiAgenda({accion:"tarea_guardar", tarea:{descripcion:desc, materia:tMatSel, tipo:tipoSel, fecha:$("#tFecha").value||null}});
      if(!d || !d.ok || !d.tarea) throw new Error((d&&d.error)||"no se pudo guardar");
      TAREAS.unshift(d.tarea);
      cerrarFormTarea();
      pintarTareas(); pintarEscritorio();
    }catch(e){
      $("#tMsg").innerHTML=`<p class="wVacio" style="color:var(--bad)">No se pudo guardar. Revisa tu conexión e intenta de nuevo.</p>`;
    }finally{ btn.disabled=false; }
  };

  // ───────── horario: vista semanal + editor ─────────
  const DIAS_CORT=["","Lunes","Martes","Miércoles","Jueves","Viernes"];
  // ───────── Mi horario: UN día a la vez ─────────
  // Antes se pintaban los 5 días abiertos, cada materia en una cápsula de color. Problemas reales
  // (auditoría del usuario): el color hacía todo el trabajo de identificación, los días y las
  // materias competían, las materias largas rompían la composición y la semana entera era una
  // pantalla interminable que la nav de abajo terminaba tapando.
  // Ahora: un SELECTOR de días (control segmentado — acá sí corresponde superficie, porque es un
  // selector real, no decoración) + el día elegido con sus materias en FILAS (ícono oficial +
  // nombre protagonista, sin píldora) + "Resto de la semana" como lista de días, no como chips.
  // NO se inventan horas: si no hay orden real, se respeta el guardado y no se rotula "Primera
  // materia" (sería un dato falso).
  let HORARIO_DIA=null;                       // 1..5, el día que se está mirando
  function diaEscolarDeHoy(){                 // fin de semana → lunes
    const d=new Date().getDay();              // 0=dom … 6=sáb
    return (d>=1 && d<=5) ? d : 1;
  }
  function materiasDelDia(d){
    return HORARIO.filter(h=>h.dia===d).sort((a,b)=>(a.orden||0)-(b.orden||0));
  }
  function conteoMaterias(n){ return n ? `${n} ${n===1?"materia":"materias"}` : "Sin clases"; }
  const CHEV=`<svg class="hoChev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>`;
  // estado compacto de un tema (uno solo por fila): dominado ⭐ · practicado ✓ · guía revisada. SVG, no emoji.
  const ICON_CHECK=`<svg viewBox="0 0 24 24" fill="none" stroke="var(--chispa-green)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>`;
  const ICON_STAR=`<svg viewBox="0 0 24 24" fill="var(--chispa-yellow)"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.4 9.7l5.8-.8z"/></svg>`;
  const ICON_GUIA=`<svg viewBox="0 0 24 24" fill="var(--chispa-turquoise)"><path d="M7 3.5h10a1 1 0 0 1 1 1V20a.6.6 0 0 1-.94.5L12 17.2 6.94 20.5A.6.6 0 0 1 6 20V4.5a1 1 0 0 1 1-1z"/></svg>`;
  const ICON_CHECK_SOLID=`<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="var(--chispa-primary)"/><path d="M7 12.4l3.2 3.2L17 9" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  function pintarHorarioSemana(){
    const cont=$("#horarioSemana"); if(!cont) return; cont.innerHTML="";
    if(!HORARIO.length){
      cont.innerHTML=`<p class="h2Empty">Aún no configuraste tu horario. Toca "Editar" y lo armas en 2 minutos (una sola vez).</p>`;
      return;
    }
    if(!HORARIO_DIA) HORARIO_DIA=diaEscolarDeHoy();
    const hoy=new Date().getDay();

    // 1 · selector de días
    const sel=document.createElement("div"); sel.className="hoSel"; sel.setAttribute("role","group");
    sel.setAttribute("aria-label","Elegir día");
    for(let d=1; d<=5; d++){
      const b=document.createElement("button"); b.type="button";
      b.className="hoDia"+(d===HORARIO_DIA?" is-sel":"");
      b.setAttribute("aria-pressed", String(d===HORARIO_DIA));
      b.innerHTML=`<span class="hoAbr">${DIAS_SEM[d-1]}</span>`+(d===hoy?`<span class="hoHoy">Hoy</span>`:"");
      b.onclick=()=>{ HORARIO_DIA=d; pintarHorarioSemana(); };
      sel.appendChild(b);
    }
    cont.appendChild(sel);

    // 2 · el día elegido
    const mats=materiasDelDia(HORARIO_DIA);
    const head=document.createElement("div"); head.className="hoHead";
    head.innerHTML=`<h3>${DIAS_CORT[HORARIO_DIA]}</h3><span>${conteoMaterias(mats.length)}</span>`;
    cont.appendChild(head);

    const lista=document.createElement("div"); lista.className="hoList";
    if(!mats.length){
      lista.innerHTML=`<p class="h2Empty">Este día no tienes clases.</p>`;
    }else{
      mats.forEach(h=>{
        // materia del aula → la fila lleva a practicarla (por eso el chevron). Las propias
        // (Caligrafía, Inteligencia Emocional…) no se practican: fila sin chevron ni acción.
        const enAula=esMateriaAula(h.materia), v=homeMateriaVisual(h.materia);
        const row=document.createElement(enAula?"button":"div");
        row.className="hoRow"; if(enAula) row.type="button";
        row.style.setProperty("--subject",v.color);
        row.innerHTML=homeMarcaMateria(h.materia,"hoMark")+
          `<b>${escapeHtml(capMateria(limpiaNombreMateria(h.materia)))}</b>`+(enAula?CHEV:"");
        if(enAula) row.onclick=()=>irAPractica(h.materia);
        lista.appendChild(row);
      });
    }
    cont.appendChild(lista);

    // 3 · resto de la semana: lista de días, NO chips. Tocar uno lo selecciona arriba.
    const tit=document.createElement("p"); tit.className="hoRestoTit"; tit.textContent="Resto de la semana";
    cont.appendChild(tit);
    const resto=document.createElement("div"); resto.className="hoResto";
    for(let d=1; d<=5; d++){
      if(d===HORARIO_DIA) continue;
      const mats=materiasDelDia(d);
      // El punto NO es decoración: lleva el color de la materia con la que ARRANCA ese día.
      // Se ve igual que en el mockup (chico y discreto) pero dice algo. Día sin clases → gris.
      const tono=mats.length ? homeMateriaVisual(mats[0].materia).color : "#D7D2E4";
      const b=document.createElement("button"); b.type="button"; b.className="hoRestoRow";
      b.style.setProperty("--tone",tono);
      b.innerHTML=`<i class="hoDot"></i><b>${DIAS_CORT[d]}</b><span>${conteoMaterias(mats.length)}</span>${CHEV}`;
      b.onclick=()=>{ HORARIO_DIA=d; pintarHorarioSemana(); cont.scrollIntoView({block:"start",behavior:"smooth"}); };
      resto.appendChild(b);
    }
    cont.appendChild(resto);
  }
  // materias base (del aula) + las "propias" que el niño agregó (caligrafía, lectura…)
  function materiasBase(){ return ((SESION&&SESION.materias)||[]).map(m=>m.nombre); }
  function esMateriaAula(nombre){ return materiasBase().some(x=>norm(x)===norm(nombre)); }
  function unicasPorNombre(lista){
    const seen=new Set(), out=[];
    lista.forEach(n=>{ const k=norm(n); if(n && !seen.has(k)){ seen.add(k); out.push(n); } });
    return out;
  }
  // materias propias ya guardadas (aparecen en el horario pero no vienen del aula)
  // ★ Una materia con marca de grado que NO es el que cursa es del AÑO PASADO, no es "propia".
  //   Sin este filtro, al cambiar de grado pasaba esto: el horario guardado decia "MUSICA 4G",
  //   el aula nueva dice "MUSICA 5G", no coincidian, y Chispa ascendia a las 22 materias viejas
  //   a "materias propias". La niña las quitaba de un dia y REAPARECIAN al instante en la lista
  //   "Agregar al lunes" de abajo — se veia como que no se podian borrar. Las materias propias
  //   de verdad (Caligrafia, Biblioteca, Comprension lectora) no llevan marca de grado y siguen
  //   pasando el filtro.
  const MARCA_GRADO = /\b([1-6])\s*([GA])\b/i;
  function esDeOtroGrado(nombre){
    const t = String(nombre || "").match(MARCA_GRADO);
    if(!t) return false;                       // sin marca de grado: materia propia legitima
    const g = infoGrado();
    if(!g) return false;                       // sin grado conocido: no descartar nada
    return `${t[1]}${t[2].toUpperCase()}` !== `${g.n}${g.tipo}`;
  }
  function materiasExtraGuardadas(){
    const base=materiasBase().map(norm);
    return unicasPorNombre(HORARIO.map(h=>h.materia)
      .filter(m=>m && !base.includes(norm(m)) && !esDeOtroGrado(m)));
  }
  // pool completo de materias para los formularios (aula + propias)
  function materiasParaFormularios(){ return unicasPorNombre([...materiasBase(), ...materiasExtraGuardadas()]); }

  // Selector de materia compacto (elige UNA): por defecto un solo botón; al tocarlo
  // abre los chips (con ícono/color); al elegir se cierra mostrando la materia elegida.
  // getSel/setSel leen y escriben la variable de selección del formulario que lo use.
  function montarSelectorMateria(cont, getSel, setSel){
    if(!cont) return;
    cont.innerHTML=""; cont.className="selMat";
    const toggle=document.createElement("button"); toggle.type="button"; toggle.className="selMatBtn";
    const panel=document.createElement("div"); panel.className="selMatPanel hidden";
    function pintarToggle(){
      const sel=getSel(), abierto=!panel.classList.contains("hidden");
      const vs = sel ? homeMateriaVisual(sel) : null;
      const etiqueta = sel
        ? `<span class="selMatCur" style="--c:${vs.color}"><span class="selMatCurIco">${svgMateria(vs.key)}</span>${escapeHtml(capMateria(limpiaNombreMateria(sel)))}</span>`
        : `<span class="selMatPh">Elegir materia</span>`;
      toggle.innerHTML = etiqueta + `<span class="selMatCar" aria-hidden="true"></span>`;
      toggle.classList.toggle("abierto", abierto);
      toggle.setAttribute("aria-expanded", String(abierto));
    }
    function abrir(v){ panel.classList.toggle("hidden", !v); pintarToggle(); }
    toggle.onclick=()=>abrir(panel.classList.contains("hidden"));
    materiasParaFormularios().forEach(nombre=>{
      const v=homeMateriaVisual(nombre);
      const b=document.createElement("button"); b.type="button"; b.className="selMatTile";
      b.style.setProperty("--c", v.color);
      b.innerHTML=`<span class="selMatTileIco">${svgMateria(v.key)}</span><span class="selMatTileNom">${escapeHtml(capMateria(limpiaNombreMateria(nombre)))}</span>`;
      b.setAttribute("aria-pressed", String(getSel()===nombre));
      b.onclick=()=>{
        const nuevo = getSel()===nombre ? "" : nombre; setSel(nuevo);
        panel.querySelectorAll(".selMatTile").forEach(c=>c.setAttribute("aria-pressed", String(c===b && !!nuevo)));
        pintarToggle(); abrir(false);
      };
      panel.appendChild(b);
    });
    cont.appendChild(toggle); cont.appendChild(panel);
    pintarToggle();
  }

  let EDIT_HORARIO=null, EDIT_DIA=1, EDIT_EXTRAS=[];   // {1:[nombres],…5:[…]} + día activo + propias nuevas
  function poolEditor(){ return unicasPorNombre([...materiasBase(), ...materiasExtraGuardadas(), ...EDIT_EXTRAS]); }
  function abrirEditorHorario(){
    EDIT_HORARIO={};
    for(let d=1; d<=5; d++) EDIT_HORARIO[d]=HORARIO.filter(h=>h.dia===d).sort((a,b)=>(a.orden||0)-(b.orden||0)).map(h=>h.materia);
    // arranca en el día que se estaba MIRANDO: si tocaste "Editar" viendo el jueves, editás el
    // jueves. Antes siempre abría en lunes y había que volver a buscar el día.
    EDIT_DIA=HORARIO_DIA||diaEscolarDeHoy(); EDIT_EXTRAS=[];
    $("#horarioEditor").classList.remove("hidden");
    renderEditorHorario();
    $("#horarioEditor").scrollTop=0;
  }
  // El editor habla el MISMO idioma que la lectura: selector de días arriba (idéntico al de
  // "Mi horario", con el conteo del día) y las materias como FILAS con su ícono, nunca chips.
  // Antes eran chips donde había que tocar en el orden correcto y volver a tocar para quitar:
  // el orden vivía en un superíndice diminuto y no se veía qué tenía el día sin leer 15 cápsulas.
  // Ahora se separa en dos listas: LO QUE TIENE ESE DÍA (numerado, con quitar explícito) y LO QUE
  // SE PUEDE AGREGAR. El orden sigue siendo el de agregado — reordenar es una función que hoy no
  // existe y esto es una migración de estética, no una feature nueva.
  function renderEditorHorario(){
    const cont=$("#horarioEditorDias"); cont.innerHTML="";
    const dia=EDIT_HORARIO[EDIT_DIA];

    // 1 · selector de días, con el conteo de cada uno
    const sel=document.createElement("div"); sel.className="hoSel"; sel.setAttribute("role","group");
    sel.setAttribute("aria-label","Elegir día a editar");
    for(let d=1; d<=5; d++){
      const n=(EDIT_HORARIO[d]||[]).length;
      const b=document.createElement("button"); b.type="button";
      b.className="hoDia"+(d===EDIT_DIA?" is-sel":"");
      b.setAttribute("aria-pressed", String(d===EDIT_DIA));
      b.innerHTML=`<span class="hoAbr">${DIAS_SEM[d-1]}</span><span class="heN">${n||"·"}</span>`;
      b.onclick=()=>{ EDIT_DIA=d; renderEditorHorario(); };
      sel.appendChild(b);
    }
    cont.appendChild(sel);

    // 2 · lo que tiene ese día
    const head=document.createElement("div"); head.className="hoHead";
    head.innerHTML=`<h3>${DIAS_CORT[EDIT_DIA]}</h3><span>${conteoMaterias(dia.length)}</span>`;
    cont.appendChild(head);

    const suyas=document.createElement("div"); suyas.className="hoList";
    if(!dia.length){
      suyas.innerHTML=`<p class="h2Empty">Aún no agregaste materias a este día. Elígelas abajo.</p>`;
    }else{
      dia.forEach((nombre,i)=>{
        const v=homeMateriaVisual(nombre);
        const row=document.createElement("div"); row.className="heRow";
        row.style.setProperty("--subject",v.color);
        row.innerHTML=`<span class="heOrden">${i+1}</span>`+homeMarcaMateria(nombre,"hoMark")+
          `<b>${escapeHtml(capMateria(limpiaNombreMateria(nombre)))}</b>`+
          `<button class="heQuitar" type="button" aria-label="Quitar ${escapeHtml(capMateria(limpiaNombreMateria(nombre)))} del ${DIAS_CORT[EDIT_DIA].toLowerCase()}"><span>−</span></button>`;
        row.querySelector(".heQuitar").onclick=()=>{ dia.splice(i,1); renderEditorHorario(); };
        suyas.appendChild(row);
      });
    }
    cont.appendChild(suyas);

    // 3 · lo que se puede agregar (solo lo que NO está ya en el día)
    const libres=poolEditor().filter(n=>!dia.some(x=>norm(x)===norm(n)));
    const tit=document.createElement("p"); tit.className="hoRestoTit";
    tit.textContent=`Agregar al ${DIAS_CORT[EDIT_DIA].toLowerCase()}`;
    cont.appendChild(tit);
    const dispo=document.createElement("div"); dispo.className="hoList";
    if(!libres.length){
      dispo.innerHTML=`<p class="h2Empty">Ya agregaste todas tus materias a este día.</p>`;
    }else{
      libres.forEach(nombre=>{
        const v=homeMateriaVisual(nombre);
        const row=document.createElement("button"); row.type="button"; row.className="heRow heRow--add";
        row.style.setProperty("--subject",v.color);
        row.innerHTML=homeMarcaMateria(nombre,"hoMark")+
          `<b>${escapeHtml(capMateria(limpiaNombreMateria(nombre)))}</b><span class="heMas" aria-hidden="true">＋</span>`;
        row.onclick=()=>{ dia.push(nombre); renderEditorHorario(); };
        dispo.appendChild(row);
      });
    }
    cont.appendChild(dispo);

    // 4 · agregar una materia propia (no está en el aula: caligrafía, lectura…)
    const addLbl=document.createElement("p"); addLbl.className="hoRestoTit";
    addLbl.textContent="¿Falta una materia?";
    cont.appendChild(addLbl);
    const add=document.createElement("div"); add.className="heAdd";
    const inp=document.createElement("input"); inp.type="text"; inp.maxLength=40;
    inp.placeholder="Caligrafía, lectura…"; inp.autocapitalize="characters";
    const btn=document.createElement("button"); btn.type="button"; btn.className="heAddBtn"; btn.textContent="Agregar";
    const agregar=()=>{
      const v=inp.value.trim(); if(!v) return;
      const V=v.toUpperCase();                        // en MAYÚSCULAS, como las demás
      if(!poolEditor().some(x=>norm(x)===norm(V))) EDIT_EXTRAS.push(V);
      if(!dia.some(x=>norm(x)===norm(V))) dia.push(V); // la suma directo al día actual
      inp.value=""; renderEditorHorario();
    };
    btn.onclick=agregar;
    inp.addEventListener("keydown", e=>{ if(e.key==="Enter"){ e.preventDefault(); agregar(); } });
    add.appendChild(inp); add.appendChild(btn); cont.appendChild(add);
  }
  $("#btnEditarHorario").onclick=()=>{ verTab("agenda"); abrirEditorHorario(); };
  $("#btnEditarHorario2").onclick=abrirEditorHorario;
  $("#btnCancelarHorario").onclick=()=>$("#horarioEditor").classList.add("hidden");
  $("#btnGuardarHorario").onclick=async()=>{
    const items=[];
    for(let d=1; d<=5; d++) (EDIT_HORARIO && EDIT_HORARIO[d] || []).forEach((m,i)=>items.push({dia:d, materia:m, orden:i+1}));
    const btn=$("#btnGuardarHorario"); btn.disabled=true; const txt=btn.textContent; btn.textContent="Guardando…";
    try{
      const d=await apiAgenda({accion:"horario_set", items});
      if(!d || !d.ok) throw new Error((d&&d.error)||"no se pudo");
      HORARIO=items.map(x=>({...x}));
      $("#horarioEditor").classList.add("hidden");
      btn.textContent=txt;
      pintarHorarioSemana(); pintarEscritorio();
    }catch(e){
      btn.textContent="No se pudo · Reintenta";
      setTimeout(()=>{ btn.textContent=txt; }, 2500);
    }finally{ btn.disabled=false; }
  };

  // ───────── novedades del aula (🆕, sin servidor) ─────────
  // Compara los módulos del aula contra el último snapshot visto en este aparato:
  // módulo nuevo o archivo más reciente → 🆕 en la materia y lista en el escritorio.
  // La "foto" de lo último visto vive POR USUARIO en el servidor (usuarios.aula_snap), no por
  // aparato: así la alerta 🆕 es igual en PC y celular y se apaga en TODOS lados al abrir la
  // materia. Además solo cuentan novedades de los últimos NOV_MAX_DIAS (por fecha del aula),
  // para que ninguna quede pegada indefinidamente. Se marca visto al ABRIR la materia.
  let NOVEDADES={};                       // materiaId → [{tema, nombre}]
  let AULA_SNAP={};                       // { materiaId: { moduloId: ts } } — cargado del servidor
  const NOV_MAX_DIAS=7;
  function snapDeMateria(m){
    const out={};
    (m.temas||[]).forEach(t=>(t.modulos||[]).forEach(mod=>{
      let mx=0; (mod.archivos||[]).forEach(f=>{ if((f.modificado||0)>mx) mx=f.modificado; });
      out[mod.id]=mx;
    }));
    return out;
  }
  async function cargarAulaSnap(){
    AULA_SNAP={};
    if(!SESION || SESION.id==null) return;
    try{
      const r=await fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"aula_snap_get",usuario_id:SESION.id})});
      const d=await r.json().catch(()=>null);
      AULA_SNAP=(d && d.snap && typeof d.snap==="object" && !Array.isArray(d.snap)) ? d.snap : {};
    }catch(_){ AULA_SNAP={}; }
  }
  function guardarAulaSnap(){
    if(!SESION || SESION.id==null) return;
    try{ fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"aula_snap_set",usuario_id:SESION.id,snap:AULA_SNAP})}); }catch(_){}
  }
  function detectarNovedades(){
    if(!SESION || !Array.isArray(SESION.materias)) return;
    NOVEDADES={};
    let base=false;
    const corte=(Date.now()/1000)-NOV_MAX_DIAS*86400;   // las fechas del aula (Moodle) van en segundos
    SESION.materias.forEach(m=>{
      if(m.id==null) return;
      const nuevo=snapDeMateria(m);
      const viejo=AULA_SNAP[m.id];
      if(!viejo){ AULA_SNAP[m.id]=nuevo; base=true; return; }   // primera vez: base silenciosa
      const items=[];
      (m.temas||[]).forEach(t=>(t.modulos||[]).forEach(mod=>{
        if(mod.tipo==="label"||mod.tipo==="subsection") return;
        const ts=nuevo[mod.id]||0;
        const cambio=!(mod.id in viejo) || ts>(viejo[mod.id]||0);
        const reciente=ts===0 ? true : ts>=corte;   // sin fecha (módulo sin archivo) → cuenta como nuevo
        if(cambio && reciente) items.push({tema:t.seccion||"", nombre:mod.nombre||""});
      }));
      if(items.length) NOVEDADES[m.id]=items;
    });
    if(base) guardarAulaSnap();   // primera vez / materia nueva → guarda la base en el servidor
  }
  function marcarAulaVista(m){
    if(!m || m.id==null || !NOVEDADES[m.id]) return;
    AULA_SNAP[m.id]=snapDeMateria(m);
    guardarAulaSnap();                             // se apaga en todos los aparatos
    delete NOVEDADES[m.id];
    gridMaterias((SESION&&SESION.materias)||[]);   // quita el 🆕 para cuando vuelva
  }
  function pintarNovedadesInicio(){
    const box=$("#novedadesWrap"); if(!box) return; box.innerHTML="";
    const ids=Object.keys(NOVEDADES); if(!ids.length) return;
    const w=document.createElement("div"); w.className="h3MoreCard";
    w.innerHTML=`<div class="h3MoreHead"><span class="h3MoreMark">${homeIcono("novedad")}</span><h3>Nuevo en tu aula</h3></div>`;
    const filas=[];
    ids.forEach(id=>{
      const m=((SESION&&SESION.materias)||[]).find(x=>String(x.id)===String(id)); if(!m) return;
      const items=NOVEDADES[id];
      const v=homeMateriaVisual(m.nombre);
      const b=document.createElement("button"); b.type="button"; b.className="h3MoreRow h3MoreRow--inCard";
      b.style.setProperty("--tone",v.color);
      const detalle=items.slice(0,2).map(i=>escapeHtml(i.nombre)).join(" · ")+(items.length>2?` · y ${items.length-2} más`:"");
      b.innerHTML=`${homeMarcaMateria(m.nombre,"h3MoreRowIcon")}<span class="h3MoreRowTx"><b>${escapeHtml(capMateria(limpiaNombreMateria(m.nombre)))} · ${items.length} ${items.length===1?"novedad":"novedades"}</b><small>${detalle}</small></span>${homeIcono("flecha")}`;
      b.onclick=()=>{ verTab("materias"); abrirMateria(m); };
      filas.push(b);
    });
    // 6 materias con novedades eran media pantalla: se ven 3 y el resto tras "Ver N más"
    const lista=document.createElement("div"); lista.className="h3MoreList";
    agColapsable(lista, filas, 3);
    w.appendChild(lista);
    box.appendChild(w);
  }

  // ───────── notas de exámenes (registro manual sobre 20) ─────────
  const NOTA_REFUERZO=14;                 // por debajo de esto sugerimos reforzar
  function colorNota(n){ return n>=16?"buena":(n>=NOTA_REFUERZO?"media":"floja"); }
  // promedio por materia: [{materia, prom, n, ultima}] ordenado de peor a mejor
  function promediosPorMateria(){
    const acc={};
    NOTAS.forEach(t=>{
      if(!t.materia) return;
      const k=norm(t.materia);
      if(!acc[k]) acc[k]={materia:t.materia, suma:0, n:0, ultima:Number(t.nota)}; // NOTAS viene fecha desc → la 1ª es la última
      acc[k].suma+=Number(t.nota); acc[k].n++;
    });
    return Object.values(acc)
      .map(a=>({materia:a.materia, prom:Math.round((a.suma/a.n)*10)/10, n:a.n, ultima:a.ultima}))
      .sort((a,b)=>a.prom-b.prom);
  }
  // Arriba de la lista va UNA línea quieta con el promedio general (los promedios POR materia ya
  // viven en el boletín del Inicio — repetir los chips acá era ruido y estética vieja).
  function pintarPromedios(){
    const box=$("#notasProm"); if(!box) return; box.innerHTML="";
    if(!NOTAS.length) return;
    const gen=promedioGeneral();
    box.innerHTML=`<p class="agProm">Promedio general <b class="nb-${colorNota(gen)}">${escapeHtml(String(gen))}</b> · ${NOTAS.length} ${NOTAS.length===1?"nota":"notas"}</p>`;
  }
  // Fila 2.0: la NOTA es la protagonista (placa grande coloreada por cómo salió: verde/ámbar/coral)
  // + título + "Materia · fecha legible" (nunca el ISO crudo). La floja invita a practicar con el
  // mismo botón del boletín del Inicio (.nbFix), no con un pill suelto de emoji.
  function filaNota(t){
    const val=Number(t.nota);
    const div=document.createElement("div"); div.className="agNota";
    const materia=capMateria(limpiaNombreMateria(t.materia||""))||"General";
    const v=homeMateriaVisual(materia); div.style.setProperty("--subject",v.color);
    div.innerHTML=`<span class="agNotaVal nb-${colorNota(val)}">${escapeHtml(String(val))}</span>`+
      `<span class="agTx"><b>${escapeHtml(t.descripcion||"Examen")}</b>`+
      `<small>${escapeHtml(materia)} · ${escapeHtml(fechaNota(t.fecha))}</small></span>`+
      `<button class="agBorrar" type="button" aria-label="Eliminar nota">${homeIcono("papelera")}</button>`;
    div.querySelector(".agBorrar").onclick=async()=>{
      if(!(await preguntar("¿Eliminar esta nota?", `${t.descripcion||"Examen"} (${val}/20)`, "Eliminar", "Cancelar"))) return;
      NOTAS=NOTAS.filter(x=>x!==t); pintarNotas(); pintarEscritorio();
      try{ await apiAgenda({accion:"nota_borrar", id:t.id}); }catch(_){}
    };
    return div;
  }
  function pintarNotas(){
    pintarPromedios();
    const cont=$("#notasList"); if(!cont) return; cont.innerHTML=""; cont.classList.remove("ag-todo");
    if(!NOTAS.length){
      cont.innerHTML=`<p class="h2Empty">Cuando te entreguen un examen, anota aquí la nota. Así ves cómo vas en cada materia y te decimos qué reforzar.</p>`;
      return;
    }
    agColapsable(cont, NOTAS.map(t=>filaNota(t)), AG_NOTAS_VISIBLES);
  }
  // ───────── "Mis notas" en el Inicio: EL BOLETÍN (rediseñado 2026-07-16) ─────────
  // Antes era una tira de chips (puntito de color + materia + número): plano, sin jerarquía, y
  // tiraba a la basura el mejor asset que hay — los íconos 3D de materia, que "Hoy" y "Continúa
  // aprendiendo" SÍ usan. Decisiones del rediseño:
  //  · El PROMEDIO GENERAL manda (es la pregunta real: "¿cómo voy?"). Va grande, en Fredoka.
  //  · Una FILA por materia con su placa de ícono 3D (componente §3.5 del doc) + barra + nota.
  //  · La barra NO es una metáfora: la nota es sobre 20, así que la barra ES la nota (nota/20).
  //    Por eso se puede comparar de un vistazo quién va bien y quién no, sin leer números.
  //  · INTERACTIVO con `<details>` nativo (mismo patrón que el menú de cuenta y la guía de padres):
  //    tocar una materia despliega SUS notas. Cero JS de toggle, accesible por teclado.
  //  · Ordenado de PEOR a MEJOR (promediosPorMateria ya lo hace): lo que necesita atención, arriba.
  // Escala: hoy las niñas tienen 1-3 notas → tiene que verse bien con UNA sola, no solo con seis.
  function promedioGeneral(){
    if(!NOTAS.length) return null;
    return Math.round((NOTAS.reduce((s,t)=>s+Number(t.nota),0)/NOTAS.length)*10)/10;
  }
  const NOTA_MAX=20;                                  // la escala venezolana; la barra se llena nota/20
  // Cuántas materias se ven de entrada. Con todas a la vista (6-7 filas) el bloque se vuelve una
  // pared y rompe la estética del Inicio: son 3, y el resto queda a un toque. Como vienen
  // ordenadas de peor a mejor, las 3 visibles son justo las que piden atención.
  const NB_VISIBLES=3;
  function pintarNotasInicio(){
    const box=$("#notasInicio"); if(!box) return; box.innerHTML="";
    if(!NOTAS.length) return;                         // sin notas, la sección entera no existe
    const proms=promediosPorMateria();                // ya viene de peor a mejor
    const gen=promedioGeneral();

    // Encabezado al MISMO nivel que "Hoy" / "Continúa aprendiendo" (antes era un <h3> dentro de una
    // tarjeta: un nivel de jerarquía de más, que lo hacía ver como un widget suelto).
    const head=document.createElement("div"); head.className="h2SectionHead";
    head.innerHTML=`<h2 id="homeNotasTit">Mis notas</h2><button class="h2TextAction" id="btnVerNotas" type="button">Ver todas</button>`;
    box.appendChild(head);

    const card=document.createElement("div"); card.className="nbCard";

    // 1 · el promedio, protagonista
    const nNotas=NOTAS.length, nMat=proms.length;
    const top=document.createElement("div"); top.className=`nbTop nb-${colorNota(gen)}`;
    top.innerHTML=`<span class="nbAvgMark" aria-hidden="true">${homeIcono("nota")}</span>`+
      `<span class="nbAvgTx"><b class="nbAvgNum">${escapeHtml(String(gen))}</b>`+
      `<span class="nbAvgLbl">Tu promedio<small>${nNotas} ${nNotas===1?"nota":"notas"} en ${nMat} ${nMat===1?"materia":"materias"}</small></span></span>`;
    card.appendChild(top);

    // 2 · una fila por materia, desplegable
    const filaDeMateria=p=>{
      const v=homeMateriaVisual(p.materia);
      const nombre=capMateria(limpiaNombreMateria(p.materia))||"General";
      const pct=Math.max(0,Math.min(100,Math.round(p.prom/NOTA_MAX*100)));
      const fila=document.createElement("details"); fila.className="nbRow";
      fila.style.setProperty("--subject",v.color);
      const suyas=NOTAS.filter(t=>t.materia&&norm(t.materia)===norm(p.materia));
      fila.innerHTML=`<summary>`+
          `${homeMarcaMateria(p.materia,"nbMark")}`+
          `<span class="nbBody"><b class="nbName">${escapeHtml(nombre)}</b>`+
          `<span class="nbBar"><i style="width:${pct}%"></i></span>`+
          `<small class="nbCount">${p.n} ${p.n===1?"nota":"notas"}</small></span>`+
          `<span class="nbVal nb-${colorNota(p.prom)}">${escapeHtml(String(p.prom))}</span>`+
          `<svg class="nbChev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>`+
        `</summary>`+
        `<ul class="nbNotas">`+suyas.map(t=>
          `<li><span class="nbNotaTx">${escapeHtml(t.descripcion||"Examen")}`+
          `<small>${escapeHtml(fechaNota(t.fecha))}</small></span>`+
          `<b class="nb-${colorNota(Number(t.nota))}">${escapeHtml(String(Number(t.nota)))}</b></li>`).join("")+
        `</ul>`;
      // La sugerencia de reforzar vive DENTRO de su materia: es SU sugerencia. Suelta al final de
      // la tarjeta se veía como un cuerpo extraño y tenía que repetir el nombre de la materia
      // ("Inglés se puede reforzar") para que se entendiera de quién era. Acá el contexto ya es la
      // materia → el texto habla de la ACCIÓN, y el ícono es el de reforzar (el de la materia ya
      // está en la fila, repetirlo sería ruido). `suyas` viene por fecha desc → la más reciente.
      const floja=suyas.find(t=>Number(t.nota)<NOTA_REFUERZO);
      if(floja){
        const b=document.createElement("button"); b.type="button"; b.className="nbFix";
        b.innerHTML=`<span class="nbFixIco">${homeIcono("refuerzo")}</span>`+
          `<span class="nbFixTx"><b>Practicar lo que salió mal</b>`+
          `<small>${escapeHtml(floja.descripcion||"tu examen")}</small></span>${homeIcono("flecha")}`;
        b.onclick=e=>{ e.preventDefault(); e.stopPropagation(); irARefuerzo(floja); };
        fila.appendChild(b);
      }
      return fila;
    };
    // UNA sola lista continua: las de más se ocultan con una clase, NO se meten en otro contenedor.
    // Con <details> el botón queda por FUERZA encima de lo oculto → al abrir daba
    // lista → botón → lista → refuerzo, o sea el bloque partido en dos. El toggle es un PIE.
    const lista=document.createElement("div"); lista.className="nbList";
    proms.forEach((p,i)=>{
      const fila=filaDeMateria(p);
      if(i>=NB_VISIBLES) fila.classList.add("nbExtra");
      lista.appendChild(fila);
    });
    card.appendChild(lista);

    const nExtra=proms.length-NB_VISIBLES;
    if(nExtra>0){
      const t=document.createElement("button"); t.type="button"; t.className="nbToggle";
      const rotulo=()=>card.classList.contains("nb-todo")
        ? "Ver menos" : `Ver ${nExtra} ${nExtra===1?"materia más":"materias más"}`;
      t.innerHTML=`<span>${rotulo()}</span><svg class="nbChev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>`;
      t.onclick=()=>{ card.classList.toggle("nb-todo"); t.querySelector("span").textContent=rotulo(); };
      card.appendChild(t);
    }

    box.appendChild(card);
    const link=$("#btnVerNotas"); if(link) link.onclick=()=>verTab("agenda");
  }
  // ───────── refuerzo desde una nota floja (con fotos del examen corregido) ─────────
  // Al tocar "Reforzar" en una nota, se abre la materia en modo refuerzo: un banner
  // invita a subir fotos del EXAMEN CORREGIDO (van a la IA al momento, NO se guardan)
  // y la generación ataca justo las preguntas que salieron mal.
  let REFUERZO=null;   // {materia, desc}
  function irARefuerzo(t){
    REFUERZO={ materia:t.materia, desc:(t.descripcion||"tu examen") };
    // MEJORAS 17 (2026-11-12): con la descripción de la nota ("Prueba de fracciones") se busca el tema
    // del aula y se entra directo a practicarlo (antes dejaba la lista de temas sin nada elegido)
    const m=materiaParecida(t.materia), tema=m && t.descripcion ? temaParaTexto(m, t.descripcion) : null;
    irAPractica(t.materia, "retos", tema && tema.seccion);   // reforzar = practicar
    pintarRefuerzoBanner();
  }
  function pintarRefuerzoBanner(){
    const b=$("#refuerzoBanner"); if(!b) return;
    if(!REFUERZO){ b.classList.add("hidden"); b.innerHTML=""; return; }
    b.innerHTML=`<p class="refTit">Reforzando: ${escapeHtml(REFUERZO.desc)}</p>
      <p class="refTxt">Si el tema no es este, vuelve atrás y elige el del examen. Si puedes, súbele fotos del examen corregido en "Tus apuntes": la práctica atacará justo lo que salió mal. Las fotos no se guardan.</p>`;
    b.classList.remove("hidden");
  }
  function limpiarRefuerzo(){ REFUERZO=null; pintarRefuerzoBanner(); }

  let nMatSel="";
  function abrirFormNota(){
    $("#formNota").classList.remove("hidden");
    $("#nDesc").value=""; $("#nNota").value=""; $("#nFecha").value=""; nMatSel=""; $("#nMsg").innerHTML="";
    montarSelectorMateria($("#nMaterias"), ()=>nMatSel, v=>{ nMatSel=v; });
    $("#nDesc").focus();
  }
  $("#btnNuevaNota").onclick=abrirFormNota;
  $("#btnCancelarNota").onclick=()=>$("#formNota").classList.add("hidden");
  $("#btnGuardarNota").onclick=async()=>{
    const valor=Number($("#nNota").value);
    if(!Number.isFinite(valor) || valor<0 || valor>20){ $("#nMsg").innerHTML=`<p class="wVacio" style="color:var(--bad)">La nota va de 0 a 20.</p>`; return; }
    const btn=$("#btnGuardarNota"); btn.disabled=true; $("#nMsg").innerHTML="";
    try{
      const d=await apiAgenda({accion:"nota_guardar", nota:{descripcion:$("#nDesc").value.trim(), materia:nMatSel, nota:valor, fecha:$("#nFecha").value||null}});
      if(!d || !d.ok || !d.nota) throw new Error((d&&d.error)||"no se pudo guardar");
      NOTAS.unshift(d.nota);
      $("#formNota").classList.add("hidden");
      pintarNotas(); pintarEscritorio();
    }catch(e){
      $("#nMsg").innerHTML=`<p class="wVacio" style="color:var(--bad)">No se pudo guardar. Revisa tu conexión e intenta de nuevo.</p>`;
    }finally{ btn.disabled=false; }
  };

  // navegación landing ↔ login ↔ "acceso en revisión"
  function ocultarVistas(){ ["#vLanding","#vLogin","#vHome","#vPendiente"].forEach(id=>$(id).classList.add("hidden")); }
  function verLanding(){ ocultarVistas(); $("#vLanding").classList.remove("hidden"); window.scrollTo({top:0}); }
  function verLogin(){ ocultarVistas(); $("#vLogin").classList.remove("hidden"); window.scrollTo({top:0}); }
  // pantalla cuando logueó bien pero el admin todavía no lo habilitó
  let tokenPendiente=null, nombrePendiente="";
  function verPendiente(nombre){
    ocultarVistas();
    const primer=(nombre||"").split(" ")[0]||"";
    $("#pendNombre").textContent = primer ? `¡Hola, ${primer}!` : "¡Hola!";
    $("#vPendiente").classList.remove("hidden"); window.scrollTo({top:0});
  }
  $("#btnReintentar").onclick = async ()=>{
    if(!tokenPendiente){ verLogin(); return; }
    const btn=$("#btnReintentar"); btn.disabled=true; const txt=btn.textContent; btn.textContent="Revisando…";
    try{
      const r = await fetch(API_MOODLE,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ token: tokenPendiente })});
      const d = await r.json();
      if(d.error) throw new Error(d.error);
      if(d.pendiente){ btn.textContent="Todavía no · Prueba en un rato"; setTimeout(()=>{btn.textContent=txt;btn.disabled=false;},2600); return; }
      SESION = { id:(d.usuario&&d.usuario.id!=null)?d.usuario.id:("u_"+(nombrePendiente||"x").toLowerCase()),
        nombre:(d.usuario&&d.usuario.nombre)||nombrePendiente, token:d.token, materias:d.materias||[],
        racha:(d.usuario&&d.usuario.racha)||0, fetched:Date.now(), sesion:d.sesion||null };
      store.set("sesion", SESION); tokenPendiente=null; entrarHome();
    }catch(e){ btn.textContent="No se pudo, reintenta"; setTimeout(()=>{btn.textContent=txt;btn.disabled=false;},2600); }
  };
  $("#btnSalirPend").onclick = ()=>{ tokenPendiente=null; verLanding(); };
  $("#btnEntrarLanding").onclick = ()=>{ $("#loginMsg").innerHTML=""; verLogin(); };
  $("#btnVolverLanding").onclick = ()=>{ $("#user").value=""; $("#pass").value=""; if(SESION) entrarHome(); else verLanding(); };

  // ── Familia (padres): el niño genera un enlace/QR para dar acceso de SOLO LECTURA a un
  //    adulto. La generación va autenticada con su token de Moodle (api/familia). El QR se
  //    carga perezosamente (solo al invitar) para no pesar el arranque.
  const API_FAMILIA = "https://aula-cam.vercel.app/api/familia";
  let qrLibProm = null;
  function cargarQR(){
    if(window.qrcode) return Promise.resolve();
    if(!qrLibProm) qrLibProm = new Promise((res,rej)=>{ const s=document.createElement("script"); s.src="qrcode.min.js"; s.onload=res; s.onerror=rej; document.head.appendChild(s); });
    return qrLibProm;
  }
  function qrDataURL(texto){ try{ const qr=window.qrcode(0,"M"); qr.addData(texto); qr.make(); return qr.createDataURL(6,12); }catch(e){ return null; } }
  function abrirFamilia(){
    if(!SESION) return;
    $("#familiaModal").classList.remove("hidden"); document.body.classList.add("modalAbierto");
    $("#famBody").innerHTML =
      `<p class="famEyebrow">Para tu familia</p>
       <h2 class="famTit">Dar acceso a un adulto</h2>
       <p class="famTxt">Crea un enlace para que tu mamá o papá vea lo que haces en Chispa: prácticas, quiz, exámenes, notas y agenda. <b>Solo pueden mirar</b>, no cambian nada.</p>
       <button class="go" id="btnCrearInvite" type="button">Crear enlace de invitación</button>
       <div id="famInviteBox"></div>
       <div id="famVinculos"></div>`;
    $("#btnCrearInvite").onclick = crearInvite;
    cargarVinculos();
  }
  function cerrarFamilia(){ $("#familiaModal").classList.add("hidden"); document.body.classList.remove("modalAbierto"); }
  async function crearInvite(){
    const btn=$("#btnCrearInvite"); if(btn){ btn.disabled=true; btn.textContent="Creando…"; }
    try{
      const r=await fetch(API_FAMILIA,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"invitar", token:SESION.token, sesion:firmaSesion()})});
      const d=await r.json().catch(()=>null);
      if(!d||!d.ok||!d.link) throw new Error();
      await mostrarInvite(d.link, d.code);
      if(btn){ btn.disabled=false; btn.textContent="Crear otro enlace"; }
      cargarVinculos();
    }catch(e){
      if(btn){ btn.disabled=false; btn.textContent="Reintentar"; }
      const box=$("#famInviteBox"); if(box) box.innerHTML=`<p class="famHint famErr">No se pudo crear el enlace. Revisa tu conexión y toca Reintentar.</p>`;
    }
  }
  async function mostrarInvite(link, code){
    const box=$("#famInviteBox"); if(!box) return;
    await cargarQR().catch(()=>{});
    const img = window.qrcode ? qrDataURL(link) : null;
    let donde="el enlace"; try{ donde=new URL(link).host+"/familia"; }catch(_){}
    box.innerHTML =
      `<div class="famCard">
        <p class="famMini">Muéstraselo a tu adulto o compártelo</p>
        ${img?`<img class="famQR" src="${img}" alt="Código QR" />`:""}
        <div class="famCode" id="famCode">${escapeHtml(code)}</div>
        <p class="famHint">Que abra <b>${escapeHtml(donde)}</b> y escriba el código, o que escanee el QR.</p>
        <div class="famBtns"><button class="otros" id="btnCompartir" type="button">${homeIcono("compartir")} Compartir</button><button class="otros" id="btnCopiar" type="button">${homeIcono("copiar")} Copiar código</button></div>
        <p class="famHint" id="famCopyMsg" hidden></p>
        <p class="famHint">Vale 24 horas y sirve en más de un teléfono (mamá, papá, o el ícono de inicio del iPhone).</p>
      </div>`;
    const share=$("#btnCompartir"), copy=$("#btnCopiar");
    // ★ "Copiar" copia el CÓDIGO (8 letras), no el enlace: el adulto lo pega en la casilla del panel.
    //   Antes copiaba el enlace entero y, al pegarlo en la casilla de 8 letras, quedaba "https://"
    //   y el panel decía que el código no servía (2026-10-28). "Compartir" sí manda el enlace,
    //   que abre el panel ya vinculado, y además lleva el código escrito por si acaso.
    // (el espacio antes del salto: si lo pegan en una casilla de una línea, el salto desaparece)
    const mensaje=`Para ver lo que hago en Chispa, abre este enlace: ${link} \nO entra a ${donde} y escribe el código: ${code}`;
    if(share) share.onclick=async()=>{
      if(navigator.share){
        try{ await navigator.share({title:"Chispa · Familia", text:mensaje}); }
        catch(e){ if(e && e.name!=="AbortError") copiar(mensaje, share, "✓ Mensaje copiado"); }   // cancelar no es error
      } else copiar(mensaje, share, "✓ Mensaje copiado");
    };
    if(copy) copy.onclick=()=>copiar(code, copy, "✓ Código copiado");
  }
  // Copiar al portapapeles con respaldo. Si NADA funciona (navegadores viejos, permisos), no se
  // finge el "Copiado": se selecciona el código en pantalla y se explica cómo copiarlo a mano.
  function copiar(txt, btn, rotulo){
    const msg=$("#famCopyMsg");
    const ok=()=>{ if(msg){ msg.hidden=true; } if(btn){ const t=btn.textContent; btn.textContent=rotulo||"✓ Copiado"; setTimeout(()=>btn.textContent=t,2000); } };
    const falla=()=>{
      const c=$("#famCode");
      if(c){ try{ const r=document.createRange(); r.selectNodeContents(c); const s=getSelection(); s.removeAllRanges(); s.addRange(r); }catch(_){} }
      if(msg){ msg.hidden=false; msg.textContent="No se pudo copiar solo: mantén presionado el código para copiarlo."; }
    };
    if(navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext)
      navigator.clipboard.writeText(txt).then(ok).catch(()=>{ fallbackCopy(txt) ? ok() : falla(); });
    else fallbackCopy(txt) ? ok() : falla();
  }
  function fallbackCopy(txt){
    try{
      const ta=document.createElement("textarea"); ta.value=txt; ta.setAttribute("readonly","");
      ta.style.cssText="position:fixed;top:0;left:0;opacity:0;font-size:16px";   // 16px: iOS no hace zoom
      document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, txt.length);
      const hecho=document.execCommand("copy"); ta.remove(); return !!hecho;
    }catch(_){ return false; }
  }
  async function cargarVinculos(){
    const box=$("#famVinculos"); if(!box) return;
    try{
      const r=await fetch(API_FAMILIA,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"vinculos", token:SESION.token, sesion:firmaSesion()})});
      const d=await r.json().catch(()=>null);
      const activos=((d&&d.vinculos)||[]).filter(v=>v.estado==="activo");
      if(!activos.length){ box.innerHTML=""; return; }
      // con varios "Adulto" iguales no se sabía cuál quitar: se agrega desde cuándo y cuándo miró
      const f=(iso)=>{ if(!iso) return ""; const n=-diasHasta(String(iso).slice(0,10)); return n===0?"hoy":n===1?"ayer":fechaNota(String(iso).slice(0,10)).toLowerCase(); };
      box.innerHTML=`<p class="famMini" style="margin-top:18px">Adultos con acceso</p>` + activos.map(v=>
        `<div class="famVin"><span class="famVinNom">${escapeHtml(v.alias||"Adulto")}<small>desde ${escapeHtml(f(v.creado))}${v.ultimo_acceso?` · miró ${escapeHtml(f(v.ultimo_acceso))}`:""}</small></span><button class="famQuitar" data-id="${v.id}" type="button">Quitar</button></div>`).join("");
      box.querySelectorAll(".famQuitar").forEach(b=>b.onclick=()=>revocarVinculo(+b.dataset.id, b));
    }catch(e){ box.innerHTML=""; }
  }
  async function revocarVinculo(id, btn){
    if(!confirm("¿Quitarle el acceso a este adulto?")) return;
    if(btn){ btn.disabled=true; btn.textContent="…"; }
    let ok=false;
    try{ const r=await fetch(API_FAMILIA,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"revocar", token:SESION.token, sesion:firmaSesion(), id})}); ok=r.ok; }catch(_){}
    if(!ok){ alert("No se pudo quitar el acceso. Revisa tu conexión y vuelve a intentar."); }   // antes fallaba en silencio
    cargarVinculos();
  }
  $("#btnFamilia").onclick = abrirFamilia;
  $("#btnCerrarFamilia").onclick = cerrarFamilia;
  $("#familiaModal").onclick = (e)=>{ if(e.target===$("#familiaModal")) cerrarFamilia(); };

  $("#btnSalirHome").onclick = ()=>{
    store.del("sesion"); SESION=null;
    materiaSel=null; temaSel=null; $("#results").innerHTML="";
    MIS_ERRORES=[]; PROGRESO=new Map();
    $("#user").value=""; $("#loginMsg").innerHTML="";
    verLanding();
  };

  // sesión vencida (token expirado): cerrar y volver al login con aviso amable
  function sesionVencida(mensaje){
    store.del("sesion"); SESION=null; materiaSel=null; temaSel=null;
    $("#results").innerHTML=""; MIS_ERRORES=[]; PROGRESO=new Map();
    verLogin();
    $("#loginMsg").innerHTML = errBox(mensaje || "Tu sesión venció. Entra de nuevo, por favor.");
  }
  // refresca las materias en segundo plano (por si la maestra subió algo nuevo),
  // usando el token guardado. Si el token venció → avisa que reconecte el aula. No bloquea la app.
  async function refrescarMaterias(){
    if(!SESION || !SESION.token) return;
    try{
      const r = await fetch(API_MOODLE,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ token: SESION.token })});
      const d = await r.json().catch(()=>null);
      // ★ 2026-11-12: el colegio invalida el token de Moodle cada pocos días. Antes eso las sacaba
      //   al login y perdían la sesión; ahora la app sigue con lo guardado (agenda, progreso, errores y
      //   estudio usan la firma de Chispa, que dura un año) y solo avisa que falta reconectar el aula.
      if(d && d.code===401){ marcarAulaDesconectada(true); return; }
      if(d && d.pendiente){ sesionVencida("Tu acceso fue pausado. Habla con el administrador."); return; }
      if(d && Array.isArray(d.materias)) marcarAulaDesconectada(false);
      if(d && d.sesion){ SESION.sesion = d.sesion; store.set("sesion", SESION); }   // firma renovada
      if(d && Array.isArray(d.materias) && d.materias.length){
        SESION.materias = d.materias;
        if(d.token) SESION.token = d.token;
        if(d.usuario && typeof d.usuario.racha === "number") SESION.racha = d.usuario.racha;
        SESION.fetched = Date.now();
        store.set("sesion", SESION);
        pintarRacha();         // la racha pudo subir hoy → refrescar el chip sin re-loguear
        detectarNovedades();   // el material fresco puede traer 🆕
        if(!$("#paneMaterias").classList.contains("hidden")) pintarMaterias();
        if(!$("#tabInicio").classList.contains("hidden")) pintarEscritorio();
      }
    }catch(e){ /* sin conexión: seguimos con lo cacheado */ }
  }

  function marcarAulaDesconectada(off){
    if(!SESION) return;
    if(!!SESION.aulaOff !== !!off){ SESION.aulaOff = !!off; store.set("sesion", SESION); }
    pintarAvisoAula();
  }
  function pintarAvisoAula(){
    const a=$("#avisoAula"); if(a) a.classList.toggle("hidden", !(SESION && SESION.aulaOff));
  }
  // Reconectar: el login del aula, con "Volver" que regresa a la app (no a la portada)
  function reconectarAula(){
    verLogin();
    if(SESION && SESION.usuario) $("#user").value = SESION.usuario;
    $("#loginMsg").innerHTML = avisoBox("Escribe tu clave del aula para traer el material nuevo. No pierdes nada de lo que has hecho.");
  }
  { const br=$("#btnReconectarAula"); if(br) br.onclick = reconectarAula; }

  // Refresco al volver al frente. En iOS la PWA standalone no tiene "deslizar para
  // refrescar" (es gesto del navegador) y al reabrir REANUDA la app congelada en vez
  // de recargarla → sin esto los datos quedan viejos hasta cerrar sesión. visibilitychange
  // (y pageshow, por el bfcache) sí disparan al reanudar; con throttle de 60s para no spamear.
  function refrescarAlVolver(){
    if(!SESION || !SESION.token || MODO_LAB) return;
    if(SESION.aulaOff) return;   // token muerto: no insistir; se reconecta con el botón
    if(Date.now() - (SESION.fetched || 0) < 60000) return;
    refrescarMaterias();
  }
  document.addEventListener("visibilitychange", ()=>{ if(!document.hidden) refrescarAlVolver(); });
  window.addEventListener("pageshow", (e)=>{ if(e.persisted) refrescarAlVolver(); });

  // ───────── avisos al teléfono (MEJORAS 2, 2026-11-12) ─────────
  // Un aviso al día, por la tarde (~4:30 pm), con lo más importante: examen mañana o pasado, algo
  // para mañana, tareas atrasadas o "hoy no has estudiado". Lo decide y lo manda el servidor
  // (herramientas/avisos.mjs). Acá: pedir permiso en un buen momento, guardar la suscripción, el
  // interruptor del menú ⋮ y abrir el lugar correcto al tocar el aviso.
  // iPhone: solo funciona con Chispa instalada en la pantalla de inicio (iOS 16.4+).
  const VAPID_PUBLICA="BGmaLBol9IU95zJpvzqhMvU8OWyRjGFRZNNUI5fpcXmaZOb8lIwqmEkFBlQj2EobmopDaaPxn1xgO5hfuqKDUa4";
  const esIOS=/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
  const instalada=()=>{ try{ return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone===true; }catch(_){ return false; } };
  function avisosPosibles(){ return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window; }
  function avisosActivos(){ return avisosPosibles() && Notification.permission==="granted" && store.get("avisos")===true; }
  function claveB64(b64){ const p="=".repeat((4-b64.length%4)%4); const s=atob((b64+p).replace(/-/g,"+").replace(/_/g,"/")); return Uint8Array.from([...s].map(c=>c.charCodeAt(0))); }
  async function suscripcionPush(crear){
    const reg=await navigator.serviceWorker.ready;
    let sub=await reg.pushManager.getSubscription();
    if(!sub && crear) sub=await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:claveB64(VAPID_PUBLICA) });
    return sub;
  }
  // → "ok" | "ios" (falta instalar) | "no" (no soportado) | "denegado"
  async function activarAvisos(){
    if(esIOS && !instalada()) return "ios";
    if(!avisosPosibles()) return "no";
    const p=await Notification.requestPermission();
    if(p!=="granted"){ store.set("avisos", false); pintarBtnAvisos(); return "denegado"; }
    try{
      const sub=await suscripcionPush(true);
      const r=await fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"push_sub",usuario_id:SESION.id,sub:sub.toJSON(),activo:true})});
      if(!r.ok) throw new Error("no se guardó");
      store.set("avisos", true); pintarBtnAvisos(); return "ok";
    }catch(e){ return "no"; }
  }
  async function desactivarAvisos(){
    store.set("avisos", false); pintarBtnAvisos();
    try{
      const sub=await suscripcionPush(false);
      if(sub){ fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"push_sub",usuario_id:SESION.id,sub:sub.toJSON(),activo:false})}).catch(()=>{}); await sub.unsubscribe(); }
    }catch(_){}
  }
  function msgAvisos(res){
    return res==="ok" ? "Listo: te aviso por la tarde lo que tengas pendiente."
      : res==="ios" ? "En iPhone, primero instala Chispa: toca Compartir y luego \"Agregar a inicio\". Después actívalos desde ahí."
      : res==="denegado" ? "El teléfono tiene los avisos bloqueados para Chispa. Puedes permitirlos en los ajustes del navegador."
      : "Este teléfono no permite avisos de Chispa.";
  }
  function pintarBtnAvisos(){
    const b=$("#btnAvisos"); if(!b) return;
    b.textContent = avisosActivos() ? "Avisos por la tarde: activados" : "Activar avisos por la tarde";
  }
  { const b=$("#btnAvisos"); if(b) b.onclick=async()=>{
      if(avisosActivos()){ if(await preguntar("¿Apagar los avisos?","Ya no te llegará el recordatorio de la tarde.","Apagar","Dejarlos")) await desactivarAvisos(); return; }
      const r=await activarAvisos();
      await preguntar(r==="ok"?"Avisos activados":"No se pudieron activar", msgAvisos(r), "Entendido", "Cerrar");
    }; }
  // Tarjeta "¿Te aviso por la tarde?" al terminar una actividad (un buen momento para pedir permiso).
  // No insiste: si dice "Ahora no", vuelve a ofrecerse recién en 7 días.
  function ofrecerAvisos(cont){
    if(!cont || MODO_LAB || !SESION || avisosActivos()) return;
    if(!avisosPosibles() && !(esIOS && !instalada())) return;
    if(avisosPosibles() && Notification.permission==="denied") return;
    if(Date.now()-(Number(store.get("avisos_no"))||0) < 7*864e5) return;
    const c=document.createElement("div"); c.className="ofreceAvisos";
    c.innerHTML=`<p><b>¿Te aviso por la tarde?</b> Un recordatorio al día con lo más importante: exámenes, tareas para mañana o tu misión.</p><div><button type="button" class="oaSi">Activar avisos</button><button type="button" class="oaNo">Ahora no</button></div>`;
    c.querySelector(".oaNo").onclick=()=>{ store.set("avisos_no", Date.now()); c.remove(); };
    c.querySelector(".oaSi").onclick=async()=>{ const r=await activarAvisos(); c.innerHTML=`<p>${escapeHtml(msgAvisos(r))}</p>`; if(r!=="ok") store.set("avisos_no", Date.now()); };
    cont.appendChild(c);
  }
  // Al tocar un aviso: "?ir=mision" abre la misión de hoy; "?ir=agenda", la agenda.
  function irDesdeAviso(dest){
    if(!SESION || !dest) return;
    if(dest==="agenda"){ verTab("agenda"); return; }
    if(dest==="rutina"){ verTab("inicio"); setTimeout(()=>{ const w=$("#rutinaWrap"); if(w && !w.classList.contains("hidden")) w.scrollIntoView({block:"start",behavior:"smooth"}); }, 250); return; }
    if(dest==="mision"){ verTab("inicio"); setTimeout(()=>{ const b=document.querySelector(".h2MissionAction"); if(b) b.click(); }, 300); }
  }
  function irPendiente(){
    const m=/[?&]ir=(mision|agenda|rutina)\b/.exec(location.search); if(!m) return;
    try{ history.replaceState(null, "", location.pathname); }catch(_){}
    setTimeout(()=>irDesdeAviso(m[1]), 1200);   // deja cargar la agenda (la misión depende de ella)
  }
  if("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message",(e)=>{
    const d=e.data||{}; if(d.chispa!=="ir") return;
    const m=/[?&]ir=(mision|agenda|rutina)\b/.exec(String(d.url||"")); if(m) irDesdeAviso(m[1]);
  });

  // ───────── RUTINA DIARIA (MODO DÍAS LIBRES / VACACIONES) ─────────
  let RUTINA = null;
  let RT_TIMER = null;
  const RT_BLOQUES = [
    { id:"lectura",    nombre:"Lectura",          tiempo:"15–20 min", color:"#4F46E5",
      ico:'<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11a3 3 0 0 1 3 3v15a3 3 0 0 0-3-3H4z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H14v18a3 3 0 0 1 3-3h3z"/>' },
    { id:"movimiento", nombre:"Movimiento",       tiempo:"15–20 min", color:"#0D9488",
      ico:'<path d="M3 12h4l2.5-6 4 12 2.5-6h5"/>' },
    { id:"creacion",   nombre:"Mente y creación", tiempo:"10–20 min", color:"#D97706",
      ico:'<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.7.6 1 1.3 1 2.1h5c0-.8.3-1.5 1-2.1A6 6 0 0 0 12 3z"/>' },
    { id:"orden",      nombre:"Aporte y orden",   tiempo:"10–15 min", color:"#2563EB",
      ico:'<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/><path d="m9.5 14 2 2 3.5-3.8"/>' },
  ];
  const RT_MOV_OPCIONES = ["Caminar", "Bailar", "Estirar / Yoga", "Bici / Patines", "Ejercicio en casa", "Deporte"];
  const RT_ENERGIAS = [
    { id:"genial",  lbl:"Con energía" },
    { id:"bien",    lbl:"Bien" },
    { id:"cansada", lbl:"Cansada" },
  ];

  async function apiRutina(body){
    const r = await fetch(API_RUTINA, {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({ ...body, usuario_id:(SESION && SESION.id) || null }),
    });
    const d = await r.json().catch(()=>null);
    if(!r.ok || !d || d.ok === false) throw new Error((d && d.error) || `HTTP ${r.status}`);
    return d;
  }
  function guardarCacheRutina(){
    if(SESION && RUTINA) store.set("rutina_cache", { uid:SESION.id, ts:Date.now(), data:RUTINA });
  }
  function pintarBtnRutina(){
    const b = $("#btnRutina"); if(!b) return;
    const on = !!(RUTINA && RUTINA.activa);
    b.textContent = on ? "Modo rutina: Activo" : "Modo rutina: Apagado";
  }
  async function cargarRutina(){
    if(!SESION || SESION.id == null) return;
    const c = store.get("rutina_cache");
    if(c && c.uid === SESION.id && c.data){
      RUTINA = c.data;
      pintarBtnRutina();
      if(!$("#tabInicio").classList.contains("hidden")) pintarRutinaInicio();
    }
    try{
      const d = await apiRutina({ accion:"estado" });
      RUTINA = d;
      guardarCacheRutina();
    }catch(_){}
    pintarBtnRutina();
    if(!$("#tabInicio").classList.contains("hidden")) pintarRutinaInicio();
  }
  {
    const btn = $("#btnRutina");
    if(btn) btn.onclick = async ()=>{
      const menu = btn.closest("details"); if(menu) menu.open = false;
      const actual = !!(RUTINA && RUTINA.activa);
      const nuevo = !actual;
      btn.disabled = true;
      try{
        await apiRutina({ accion:"switch", activa:nuevo });
        if(!RUTINA) await cargarRutina();
        if(RUTINA){ RUTINA.activa = nuevo; guardarCacheRutina(); }
        pintarBtnRutina();
        pintarRutinaInicio();
        if(nuevo){
          const w = $("#rutinaWrap");
          if(w) w.scrollIntoView({ block:"start", behavior:"smooth" });
        }
      }catch(e){
        alert("No se pudo cambiar el modo rutina. Revisa la conexión o que la tabla esté lista.");
      }finally{ btn.disabled = false; }
    };
  }

  function rtSubtituloBloque(b, reg){
    const d = (reg && reg.datos) || {};
    if(reg){
      if(b.id === "lectura"){
        const pags = d.pag_desde && d.pag_hasta ? `Págs. ${d.pag_desde}–${d.pag_hasta}` : "Lectura lista";
        return `${d.titulo || "Libro"} · ${pags}`;
      }
      if(b.id === "movimiento"){
        const min = reg.duracion_min ? ` · ${reg.duracion_min} min` : "";
        return `${d.actividad || "Actividad"}${min}${d.resumen ? ` — ${d.resumen}` : ""}`;
      }
      if(b.id === "creacion") return d.titulo || d.resultado || "Reto completado";
      if(b.id === "orden") return d.tarea || "Aporte listo";
    }
    if(b.id === "lectura"){
      const lib = RUTINA && RUTINA.libro;
      if(lib){
        const prog = lib.total_paginas ? `Pág. ${lib.pagina_actual || 0} de ${lib.total_paginas}` : (lib.pagina_actual ? `Vas por la pág. ${lib.pagina_actual}` : "Listo para empezar");
        return `${lib.titulo} · ${prog}`;
      }
      return "Elige tu libro y lee un tramo corto";
    }
    if(b.id === "movimiento") return "Muévete un rato y anota qué hiciste";
    if(b.id === "creacion") return "Elige 1 de las 3 ideas creativas de hoy";
    return "Una tarea corta para ordenar o ayudar";
  }

  function pintarRutinaInicio(){
    const wrap = $("#rutinaWrap"); if(!wrap) return;
    if(!RUTINA || !RUTINA.activa){
      wrap.classList.add("hidden"); wrap.innerHTML = "";
      return;
    }
    wrap.classList.remove("hidden");
    const regs = RUTINA.registrosHoy || {};
    const hechos = RT_BLOQUES.filter(b => !!regs[b.id]).length;
    const circ = 2 * Math.PI * 22;
    const offset = circ * (1 - hechos / 4);
    const sub = hechos === 0
      ? "4 bloques cortos de 10 a 20 min, en el orden que prefieras."
      : hechos < 4
      ? `Llevas ${hechos} de 4 hoy. Sigue con el que más te provoque.`
      : "Completaste tus 4 bloques de hoy. Disfruta el resto del día.";

    const sem = Array.isArray(RUTINA.semana) ? RUTINA.semana : [];
    const metaDias = RUTINA.metaDias || 5;
    const diasOk = RUTINA.diasCumplidos || 0;
    const comodines = Math.max(0, 7 - metaDias);

    wrap.innerHTML = `
      <div class="rtHero">
        <div class="rtHeroTop">
          <div class="rtHeroTx">
            <span class="rtEyebrow"><i></i>Modo rutina</span>
            <h2 class="rtTitle">Tu día</h2>
            <p class="rtSub">${escapeHtml(sub)}</p>
          </div>
          <div class="rtRing" aria-label="${hechos} de 4 bloques completados">
            <svg viewBox="0 0 54 54">
              <circle class="rtRingBg" cx="27" cy="27" r="22"></circle>
              <circle class="rtRingFg" cx="27" cy="27" r="22" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
            </svg>
            <span class="rtRingVal">${hechos}/4</span>
          </div>
        </div>
        ${sem.length ? `
        <div class="rtWeekWrap">
          <div class="rtWeekHead">
            <span>Meta de la semana: <b>${diasOk} de ${metaDias} días</b></span>
            <span>${comodines ? `${comodines} ${comodines === 1 ? "día libre" : "días libres"}` : "Semana completa"}</span>
          </div>
          <div class="rtWeek">
            ${sem.map((d, idx)=>{
              const ok = (d.hechos || 0) >= 3;
              return `<div class="rtDay${d.esHoy ? " is-hoy" : ""}${ok ? " is-ok" : ""}" title="${escapeHtml(DIAS_SEM[idx])}: ${d.hechos || 0}/4">
                <span>${DIAS_SEM[idx]}</span>
                <span class="rtDayDot">${ok ? '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' : (d.hechos || "·")}</span>
              </div>`;
            }).join("")}
          </div>
        </div>` : ""}
      </div>
      <div class="rtGrid">
        ${RT_BLOQUES.map(b=>{
          const reg = regs[b.id];
          const done = !!reg;
          return `<button type="button" class="rtCard${done ? " is-done" : ""}" data-rt-bloque="${b.id}" style="--rt:${b.color}">
            <span class="rtIco" aria-hidden="true"><svg viewBox="0 0 24 24">${b.ico}</svg></span>
            <span class="rtBody">
              <span class="rtHead"><span class="rtName">${escapeHtml(b.nombre)}</span><span class="rtTime">${escapeHtml(done && reg.duracion_min ? `${reg.duracion_min} min` : b.tiempo)}</span></span>
              <span class="rtDesc">${escapeHtml(rtSubtituloBloque(b, reg))}</span>
            </span>
            <span class="rtCheck" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>
          </button>`;
        }).join("")}
      </div>
    `;
    wrap.querySelectorAll("[data-rt-bloque]").forEach(btn=>{
      btn.onclick = ()=>abrirRutinaModal(btn.dataset.rtBloque);
    });
  }

  function detenerTimerRutina(){
    if(RT_TIMER){ clearInterval(RT_TIMER); RT_TIMER = null; }
  }
  function cerrarRutinaModal(){
    detenerTimerRutina();
    const m = $("#rutinaModal"); if(m) m.classList.add("hidden");
  }
  {
    const btnC = $("#btnCerrarRutina"); if(btnC) btnC.onclick = cerrarRutinaModal;
    const ov = $("#rutinaModal"); if(ov) ov.addEventListener("click", e=>{ if(e.target === ov) cerrarRutinaModal(); });
  }

  function montarTimerRutina(container, minDefault){
    detenerTimerRutina();
    let totalSeg = (minDefault || 15) * 60;
    let restSeg = totalSeg;
    let corriendo = false;
    const box = document.createElement("div"); box.className = "rtTimer";
    const fmt = (s)=>{ const m = Math.floor(s/60), sc = s%60; return `${String(m).padStart(2,"0")}:${String(sc).padStart(2,"0")}`; };
    box.innerHTML = `
      <div class="rtTimerLeft">
        <span class="rtTimerVal" data-tval>${fmt(restSeg)}</span>
        <div class="rtTimerBtns">
          ${[10,15,20].map(m=>`<button type="button" class="rtTBtn${m===minDefault?" is-on":""}" data-tmin="${m}">${m}m</button>`).join("")}
        </div>
      </div>
      <div class="rtTimerBtns">
        <button type="button" class="rtTBtn rtTBtn--go" data-tgo>Iniciar</button>
        <button type="button" class="rtTBtn" data-treset>Reiniciar</button>
      </div>
    `;
    const valEl = box.querySelector("[data-tval]");
    const goBtn = box.querySelector("[data-tgo]");
    const pintar = ()=>{
      valEl.textContent = fmt(restSeg);
      valEl.classList.toggle("is-run", corriendo && restSeg > 0);
      valEl.classList.toggle("is-end", restSeg === 0);
      goBtn.textContent = restSeg === 0 ? "Listo" : (corriendo ? "Pausar" : "Iniciar");
    };
    box.querySelectorAll("[data-tmin]").forEach(b=>{
      b.onclick = ()=>{
        detenerTimerRutina(); corriendo = false;
        totalSeg = Number(b.dataset.tmin) * 60; restSeg = totalSeg;
        box.querySelectorAll("[data-tmin]").forEach(x=>x.classList.toggle("is-on", x === b));
        pintar();
      };
    });
    goBtn.onclick = ()=>{
      if(restSeg === 0) return;
      if(corriendo){ detenerTimerRutina(); corriendo = false; pintar(); return; }
      corriendo = true; pintar();
      RT_TIMER = setInterval(()=>{
        restSeg = Math.max(0, restSeg - 1);
        if(restSeg === 0){ detenerTimerRutina(); corriendo = false; }
        pintar();
      }, 1000);
    };
    box.querySelector("[data-treset]").onclick = ()=>{
      detenerTimerRutina(); corriendo = false; restSeg = totalSeg; pintar();
    };
    container.appendChild(box);
    return { minutosTranscurridos: ()=>Math.max(1, Math.round((totalSeg - restSeg) / 60) || Math.round(totalSeg / 60)) };
  }

  function actualizarRegistroLocal(bloque, reg){
    if(!RUTINA) return;
    if(!RUTINA.registrosHoy) RUTINA.registrosHoy = {};
    if(reg) RUTINA.registrosHoy[bloque] = reg;
    else delete RUTINA.registrosHoy[bloque];
    const hoy = RUTINA.hoy;
    const hechosHoy = Object.keys(RUTINA.registrosHoy).length;
    if(Array.isArray(RUTINA.semana)){
      const dHoy = RUTINA.semana.find(d => d.esHoy || d.fecha === hoy);
      if(dHoy){ dHoy.hechos = hechosHoy; dHoy.bloques = Object.keys(RUTINA.registrosHoy); }
      RUTINA.diasCumplidos = RUTINA.semana.filter(d => (d.hechos || 0) >= 3).length;
    }
    guardarCacheRutina();
    pintarRutinaInicio();
  }

  function abrirRutinaModal(bloqueId){
    const b = RT_BLOQUES.find(x => x.id === bloqueId); if(!b || !RUTINA) return;
    detenerTimerRutina();
    const modal = $("#rutinaModal"), body = $("#rutinaModalBody");
    if(!modal || !body) return;
    modal.classList.remove("hidden");
    const reg = (RUTINA.registrosHoy || {})[bloqueId] || null;
    body.innerHTML = `
      <div class="rtMHead">
        <span class="rtIco" style="--rt:${b.color}" aria-hidden="true"><svg viewBox="0 0 24 24">${b.ico}</svg></span>
        <div class="rtMHeadTx">
          <h2 id="rtModalTit">${escapeHtml(b.nombre)}</h2>
          <p>${escapeHtml(b.tiempo)} · a tu ritmo</p>
        </div>
      </div>
      <div data-rt-inner></div>
    `;
    const inner = body.querySelector("[data-rt-inner]");
    if(bloqueId === "lectura") renderModalLectura(inner, reg);
    else if(bloqueId === "movimiento") renderModalMovimiento(inner, reg);
    else if(bloqueId === "creacion") renderModalCreacion(inner, reg);
    else renderModalOrden(inner, reg);
  }

  function renderModalLectura(inner, reg){
    const lib = RUTINA.libro;
    if(reg && reg.datos && !inner.dataset.editando){
      const d = reg.datos;
      inner.innerHTML = `
        <div class="rtDoneSummary">
          <b>${escapeHtml(d.titulo || (lib && lib.titulo) || "Lectura de hoy")}</b><br>
          ${d.pag_desde && d.pag_hasta ? `Páginas ${d.pag_desde} a ${d.pag_hasta}` : "Bloque completado"}${reg.duracion_min ? ` · ${reg.duracion_min} min` : ""}
        </div>
        ${d.feedback ? `<div class="rtFeedback"><b>Comentario de Chispa</b>${escapeHtml(d.feedback)}</div>` : ""}
        ${d.preguntas && d.preguntas.concreta ? `
          <div class="rtQBox">
            <div class="rtQItem"><p>${escapeHtml(d.preguntas.concreta)}</p><small style="color:var(--muted)">Tu respuesta: ${escapeHtml((d.respuestas && d.respuestas.concreta) || "—")}</small></div>
            ${d.preguntas.abierta ? `<div class="rtQItem"><p>${escapeHtml(d.preguntas.abierta)}</p><small style="color:var(--muted)">Tu respuesta: ${escapeHtml((d.respuestas && d.respuestas.abierta) || "—")}</small></div>` : ""}
          </div>` : ""}
        <div class="rtActions">
          <button type="button" class="go" data-rt-cerrar>Listo</button>
          <button type="button" class="otros" data-rt-editar>Registrar más páginas hoy</button>
          <button type="button" class="rtQuietBtn" data-rt-desmarcar>Desmarcar este bloque</button>
        </div>
      `;
      inner.querySelector("[data-rt-cerrar]").onclick = cerrarRutinaModal;
      inner.querySelector("[data-rt-editar]").onclick = ()=>{ inner.dataset.editando = "1"; renderModalLectura(inner, null); };
      inner.querySelector("[data-rt-desmarcar]").onclick = async ()=>{
        try{ await apiRutina({ accion:"desmarcar", bloque:"lectura" }); actualizarRegistroLocal("lectura", null); cerrarRutinaModal(); }catch(_){}
      };
      return;
    }

    let editandoLibro = !lib;
    let fotosLec = [];
    let preguntasIA = null;
    const pintar = ()=>{
      inner.innerHTML = "";
      const timer = montarTimerRutina(inner, 15);
      const curLib = RUTINA.libro;

      const sec = document.createElement("div");
      if(editandoLibro){
        sec.innerHTML = `
          <div class="rtQBox">
            <p class="rtLbl">${curLib ? "Cambiar libro actual" : "Elige el libro que vas a leer"}</p>
            <div class="rtField"><label>Título del libro</label><input class="rtInput" data-lb-tit maxlength="140" placeholder="ej: El Principito" value="${escapeHtml((curLib && curLib.titulo) || "")}"></div>
            <div class="rtField"><label>Autor (opcional)</label><input class="rtInput" data-lb-aut maxlength="100" placeholder="ej: Antoine de Saint-Exupéry" value="${escapeHtml((curLib && curLib.autor) || "")}"></div>
            <div class="rtRow2">
              <div class="rtField"><label>Total páginas (opcional)</label><input class="rtInput" data-lb-tot type="number" min="1" max="5000" placeholder="120" value="${curLib && curLib.total_paginas ? curLib.total_paginas : ""}"></div>
              <div class="rtField"><label>Página actual</label><input class="rtInput" data-lb-act type="number" min="0" max="5000" placeholder="0" value="${curLib ? (curLib.pagina_actual || 0) : 0}"></div>
            </div>
            <div class="rtErr hidden" data-lb-err></div>
            <div class="rtActions">
              <button type="button" class="go" data-lb-save>Guardar libro</button>
              ${curLib ? `<button type="button" class="otros" data-lb-cancel>Cancelar</button>` : ""}
            </div>
          </div>
        `;
        inner.appendChild(sec);
        const btnCancel = sec.querySelector("[data-lb-cancel]");
        if(btnCancel) btnCancel.onclick = ()=>{ editandoLibro = false; pintar(); };
        sec.querySelector("[data-lb-save]").onclick = async (e)=>{
          const tit = sec.querySelector("[data-lb-tit]").value.trim();
          const err = sec.querySelector("[data-lb-err]");
          if(!tit){ err.textContent = "Escribe el título del libro."; err.classList.remove("hidden"); return; }
          err.classList.add("hidden");
          const b = e.currentTarget; b.disabled = true; b.textContent = "Guardando…";
          try{
            const res = await apiRutina({
              accion:"libro_guardar",
              titulo:tit,
              autor:sec.querySelector("[data-lb-aut]").value.trim(),
              total_paginas:sec.querySelector("[data-lb-tot]").value,
              pagina_actual:sec.querySelector("[data-lb-act]").value,
            });
            RUTINA.libro = res.libro;
            guardarCacheRutina();
            pintarRutinaInicio();
            editandoLibro = false;
            pintar();
          }catch(ex){
            err.textContent = ex.message || "No se pudo guardar el libro."; err.classList.remove("hidden");
            b.disabled = false; b.textContent = "Guardar libro";
          }
        };
        return;
      }

      const pagSugDesde = Math.max(1, (curLib.pagina_actual || 0) + 1);
      const pagSugHasta = curLib.total_paginas ? Math.min(curLib.total_paginas, pagSugDesde + 9) : pagSugDesde + 9;

      sec.innerHTML = `
        <div class="rtBookBar">
          <div class="rtBookTx">
            <b>${escapeHtml(curLib.titulo)}${curLib.tiene_pdf ? `<span class="rtBadgePdf">PDF listo</span>` : ""}</b>
            <small>${curLib.autor ? `${escapeHtml(curLib.autor)} · ` : ""}${curLib.total_paginas ? `Vas en pág. ${curLib.pagina_actual || 0} de ${curLib.total_paginas}` : `Vas en pág. ${curLib.pagina_actual || 0}`}</small>
          </div>
          <button type="button" class="h2TextAction" data-lb-chg>Cambiar</button>
        </div>

        ${!preguntasIA ? `
          <div class="rtRow2">
            <div class="rtField"><label>Leí desde pág.</label><input class="rtInput" data-pg-desde type="number" min="1" max="5000" value="${pagSugDesde}"></div>
            <div class="rtField"><label>Hasta pág.</label><input class="rtInput" data-pg-hasta type="number" min="1" max="5000" value="${pagSugHasta}"></div>
          </div>

          ${!curLib.tiene_pdf ? `
            <div class="rtField">
              <label>Libro físico: sube 1 o 2 fotos de las páginas (opcional)</label>
              <div class="rtFotos" data-rt-fotos></div>
              <input type="file" accept="image/*" multiple class="hidden" data-rt-finput>
              <button type="button" class="otros" data-rt-addfoto style="min-height:40px;font-size:.84rem">+ Agregar foto de página</button>
            </div>
            <div class="rtField">
              <label>O cuéntame en una frase qué pasó en estas páginas</label>
              <textarea class="rtTextarea" data-rt-resumen maxlength="500" placeholder="ej: El protagonista encontró una puerta escondida detrás de la biblioteca…"></textarea>
            </div>
          ` : `<p class="rtSub" style="margin-bottom:12px">Chispa tiene este libro cargado y solo te preguntará sobre las páginas que leíste hoy (sin spoilers).</p>`}

          <div class="rtErr hidden" data-rt-err></div>
          <div class="rtActions">
            <button type="button" class="go" data-rt-preg>Listo, pregúntame sobre lo que leí</button>
            <button type="button" class="rtQuietBtn" data-rt-solo>Guardar solo las páginas sin preguntas</button>
          </div>
        ` : `
          <div class="rtQBox">
            ${preguntasIA.saludo ? `<p class="rtQSaludo">${escapeHtml(preguntasIA.saludo)}</p>` : ""}
            <div class="rtQItem">
              <p>1. ${escapeHtml(preguntasIA.concreta)}</p>
              <textarea class="rtTextarea" data-r-conc maxlength="600" placeholder="Tu respuesta…"></textarea>
            </div>
            <div class="rtQItem">
              <p>2. ${escapeHtml(preguntasIA.abierta)}</p>
              <textarea class="rtTextarea" data-r-abie maxlength="600" placeholder="¿Qué opinas o qué crees que pasará?"></textarea>
            </div>
          </div>
          <div class="rtErr hidden" data-rt-err></div>
          <div class="rtActions">
            <button type="button" class="go" data-rt-resp>Enviar mis respuestas</button>
            <button type="button" class="otros" data-rt-volver>Cambiar páginas</button>
          </div>
        `}
      `;
      inner.appendChild(sec);

      sec.querySelector("[data-lb-chg]").onclick = ()=>{ editandoLibro = true; preguntasIA = null; pintar(); };

      if(!preguntasIA){
        const fotosBox = sec.querySelector("[data-rt-fotos]");
        const fInput = sec.querySelector("[data-rt-finput]");
        const fBtn = sec.querySelector("[data-rt-addfoto]");
        const pintarFotosLec = ()=>{
          if(!fotosBox) return;
          fotosBox.innerHTML = "";
          fotosLec.forEach((f, idx)=>{
            const d = document.createElement("div"); d.className = "rtFotoThumb";
            d.innerHTML = `<img src="data:${f.mime};base64,${f.data}" alt="Página ${idx+1}"><button type="button" aria-label="Quitar foto">×</button>`;
            d.querySelector("button").onclick = ()=>{ fotosLec.splice(idx, 1); pintarFotosLec(); };
            fotosBox.appendChild(d);
          });
          if(fBtn) fBtn.classList.toggle("hidden", fotosLec.length >= 2);
        };
        if(fBtn && fInput){
          pintarFotosLec();
          fBtn.onclick = ()=>fInput.click();
          fInput.onchange = async (e)=>{
            for(const f of [...(e.target.files || [])]){
              if(fotosLec.length >= 2) break;
              if(!/^image\//.test(f.type || "")) continue;
              try{ fotosLec.push(await comprimirImagen(f, 1500, 0.8)); }catch(_){}
            }
            fInput.value = "";
            pintarFotosLec();
          };
        }

        const leerPags = ()=>{
          const d = Math.max(1, parseInt(sec.querySelector("[data-pg-desde]").value, 10) || pagSugDesde);
          const h = Math.max(d, parseInt(sec.querySelector("[data-pg-hasta]").value, 10) || d);
          return { d, h };
        };

        sec.querySelector("[data-rt-preg]").onclick = async (e)=>{
          const { d, h } = leerPags();
          const resEl = sec.querySelector("[data-rt-resumen]");
          const resumen = resEl ? resEl.value.trim() : "";
          const err = sec.querySelector("[data-rt-err]");
          if(!curLib.tiene_pdf && !fotosLec.length && !resumen){
            err.textContent = "Sube 1 o 2 fotos de las páginas o escribe una frase breve de lo que leíste.";
            err.classList.remove("hidden"); return;
          }
          err.classList.add("hidden");
          const b = e.currentTarget; b.disabled = true; b.textContent = "Preparando tus preguntas…";
          try{
            const ia = await apiRutina({
              accion:"lectura_preguntar",
              libro_id:curLib.id,
              titulo:curLib.titulo,
              pag_desde:d,
              pag_hasta:h,
              resumen_libre:resumen,
              fotos:fotosLec,
            });
            preguntasIA = { ...ia, pag_desde:d, pag_hasta:h };
            pintar();
          }catch(ex){
            err.textContent = ex.message || "No pudimos generar las preguntas. Intenta de nuevo.";
            err.classList.remove("hidden");
            b.disabled = false; b.textContent = "Listo, pregúntame sobre lo que leí";
          }
        };

        sec.querySelector("[data-rt-solo]").onclick = async (e)=>{
          const { d, h } = leerPags();
          const b = e.currentTarget; b.disabled = true; b.textContent = "Guardando…";
          try{
            const res = await apiRutina({
              accion:"completar",
              bloque:"lectura",
              duracion_min:timer.minutosTranscurridos(),
              datos:{ libro_id:curLib.id, titulo:curLib.titulo, pag_desde:d, pag_hasta:h, fuente:"registro" },
            });
            curLib.pagina_actual = h;
            actualizarRegistroLocal("lectura", res.registro);
            cerrarRutinaModal();
          }catch(ex){
            const err = sec.querySelector("[data-rt-err]");
            err.textContent = ex.message || "No se pudo guardar."; err.classList.remove("hidden");
            b.disabled = false; b.textContent = "Guardar solo las páginas sin preguntas";
          }
        };
      } else {
        sec.querySelector("[data-rt-volver]").onclick = ()=>{ preguntasIA = null; pintar(); };
        sec.querySelector("[data-rt-resp]").onclick = async (e)=>{
          const r1 = sec.querySelector("[data-r-conc]").value.trim();
          const r2 = sec.querySelector("[data-r-abie]").value.trim();
          const err = sec.querySelector("[data-rt-err]");
          if(!r1 && !r2){ err.textContent = "Escribe al menos una respuesta antes de enviar."; err.classList.remove("hidden"); return; }
          err.classList.add("hidden");
          const b = e.currentTarget; b.disabled = true; b.textContent = "Leyendo tus respuestas…";
          try{
            const res = await apiRutina({
              accion:"lectura_responder",
              libro_id:curLib.id,
              titulo:curLib.titulo,
              pag_desde:preguntasIA.pag_desde,
              pag_hasta:preguntasIA.pag_hasta,
              duracion_min:timer.minutosTranscurridos(),
              fuente:preguntasIA.fuente,
              preguntas:{ concreta:preguntasIA.concreta, abierta:preguntasIA.abierta },
              respuestas:{ concreta:r1, abierta:r2 },
            });
            curLib.pagina_actual = preguntasIA.pag_hasta;
            actualizarRegistroLocal("lectura", res.registro);
            delete inner.dataset.editando;
            renderModalLectura(inner, res.registro);
          }catch(ex){
            err.textContent = ex.message || "No se pudo guardar. Intenta otra vez.";
            err.classList.remove("hidden");
            b.disabled = false; b.textContent = "Enviar mis respuestas";
          }
        };
      }
    };
    pintar();
  }

  function renderModalMovimiento(inner, reg){
    const d = (reg && reg.datos) || {};
    let actSel = d.actividad || RT_MOV_OPCIONES[0];
    let durSel = (reg && reg.duracion_min) || 15;
    let eneSel = d.energia || "bien";
    inner.innerHTML = "";
    const timer = montarTimerRutina(inner, durSel);
    const sec = document.createElement("div");
    sec.innerHTML = `
      <p class="rtLbl">¿Cómo te moviste hoy?</p>
      <div class="rtChips" data-mov-chips>
        ${RT_MOV_OPCIONES.map(x=>`<button type="button" class="rtChip" data-mov="${escapeHtml(x)}" aria-pressed="${x===actSel}">${escapeHtml(x)}</button>`).join("")}
      </div>
      <div class="rtField"><label>Otra actividad (opcional)</label><input class="rtInput" data-mov-otro maxlength="80" placeholder="ej: nadar, patinar, saltar la cuerda" value="${RT_MOV_OPCIONES.includes(actSel) ? "" : escapeHtml(actSel)}"></div>
      <p class="rtLbl">¿Cuánto tiempo?</p>
      <div class="rtChips" data-dur-chips>
        ${[10,15,20,30].map(m=>`<button type="button" class="rtChip" data-dur="${m}" aria-pressed="${m===durSel}">${m} min</button>`).join("")}
      </div>
      <p class="rtLbl">¿Cómo te sentiste?</p>
      <div class="rtChips" data-ene-chips>
        ${RT_ENERGIAS.map(e=>`<button type="button" class="rtChip" data-ene="${e.id}" aria-pressed="${e.id===eneSel}">${escapeHtml(e.lbl)}</button>`).join("")}
      </div>
      <div class="rtField"><label>Resumen corto</label><textarea class="rtTextarea" data-mov-res maxlength="300" placeholder="ej: Hice 15 min de baile y estiramiento en la sala">${escapeHtml(d.resumen || "")}</textarea></div>
      <div class="rtErr hidden" data-rt-err></div>
      <div class="rtActions">
        <button type="button" class="go" data-rt-save>${reg ? "Actualizar movimiento" : "Marcar movimiento completado"}</button>
        ${reg ? `<button type="button" class="rtQuietBtn" data-rt-desmarcar>Desmarcar este bloque</button>` : ""}
      </div>
    `;
    inner.appendChild(sec);
    sec.querySelectorAll("[data-mov]").forEach(b=>b.onclick=()=>{
      actSel = b.dataset.mov;
      sec.querySelector("[data-mov-otro]").value = "";
      sec.querySelectorAll("[data-mov]").forEach(x=>x.setAttribute("aria-pressed", String(x === b)));
    });
    sec.querySelectorAll("[data-dur]").forEach(b=>b.onclick=()=>{
      durSel = Number(b.dataset.dur);
      sec.querySelectorAll("[data-dur]").forEach(x=>x.setAttribute("aria-pressed", String(x === b)));
    });
    sec.querySelectorAll("[data-ene]").forEach(b=>b.onclick=()=>{
      eneSel = b.dataset.ene;
      sec.querySelectorAll("[data-ene]").forEach(x=>x.setAttribute("aria-pressed", String(x === b)));
    });
    sec.querySelector("[data-rt-save]").onclick = async (e)=>{
      const otro = sec.querySelector("[data-mov-otro]").value.trim();
      const actividad = otro || actSel;
      const resumen = sec.querySelector("[data-mov-res]").value.trim();
      const err = sec.querySelector("[data-rt-err]");
      if(!actividad){ err.textContent = "Elige o escribe tu actividad."; err.classList.remove("hidden"); return; }
      err.classList.add("hidden");
      const b = e.currentTarget; b.disabled = true; b.textContent = "Guardando…";
      try{
        const res = await apiRutina({
          accion:"completar",
          bloque:"movimiento",
          duracion_min:durSel || timer.minutosTranscurridos(),
          datos:{ actividad, energia:eneSel, resumen },
        });
        actualizarRegistroLocal("movimiento", res.registro);
        cerrarRutinaModal();
      }catch(ex){
        err.textContent = ex.message || "No se pudo guardar."; err.classList.remove("hidden");
        b.disabled = false; b.textContent = "Marcar movimiento completado";
      }
    };
    const desm = sec.querySelector("[data-rt-desmarcar]");
    if(desm) desm.onclick = async ()=>{
      try{ await apiRutina({ accion:"desmarcar", bloque:"movimiento" }); actualizarRegistroLocal("movimiento", null); cerrarRutinaModal(); }catch(_){}
    };
  }

  function renderModalCreacion(inner, reg){
    const d = (reg && reg.datos) || {};
    const tarjetas = (RUTINA && Array.isArray(RUTINA.tarjetasHoy) && RUTINA.tarjetasHoy.length) ? RUTINA.tarjetasHoy : [];
    let sel = tarjetas.find(t => t.id === d.tarjeta_id) || tarjetas[0] || { id:"libre", cat:"Libre", titulo:"Idea propia", prompt:"Crea o investiga algo durante 15 minutos." };
    inner.innerHTML = "";
    const timer = montarTimerRutina(inner, 15);
    const sec = document.createElement("div");
    sec.innerHTML = `
      <p class="rtLbl">Elige 1 idea para hoy</p>
      <div class="rtIdeas">
        ${tarjetas.map(t=>`<button type="button" class="rtIdea" data-tid="${escapeHtml(t.id)}" aria-pressed="${t.id===sel.id}">
          <div class="rtIdeaTop"><b>${escapeHtml(t.titulo)}</b><span class="rtIdeaCat">${escapeHtml(t.cat)}</span></div>
          <p>${escapeHtml(t.prompt)}</p>
        </button>`).join("")}
      </div>
      <div class="rtField"><label>¿Qué hiciste, creaste o descubriste?</label><textarea class="rtTextarea" data-cr-res maxlength="500" placeholder="Cuéntalo brevemente en tus palabras…">${escapeHtml(d.resultado || "")}</textarea></div>
      <div class="rtErr hidden" data-rt-err></div>
      <div class="rtActions">
        <button type="button" class="go" data-rt-save>${reg ? "Actualizar bloque" : "Marcar mente y creación lista"}</button>
        ${reg ? `<button type="button" class="rtQuietBtn" data-rt-desmarcar>Desmarcar este bloque</button>` : ""}
      </div>
    `;
    inner.appendChild(sec);
    sec.querySelectorAll("[data-tid]").forEach(b=>b.onclick=()=>{
      sel = tarjetas.find(t => t.id === b.dataset.tid) || sel;
      sec.querySelectorAll("[data-tid]").forEach(x=>x.setAttribute("aria-pressed", String(x === b)));
    });
    sec.querySelector("[data-rt-save]").onclick = async (e)=>{
      const resultado = sec.querySelector("[data-cr-res]").value.trim();
      const err = sec.querySelector("[data-rt-err]");
      if(!resultado){ err.textContent = "Escribe en una o dos líneas qué hiciste o descubriste."; err.classList.remove("hidden"); return; }
      err.classList.add("hidden");
      const b = e.currentTarget; b.disabled = true; b.textContent = "Guardando…";
      try{
        const res = await apiRutina({
          accion:"completar",
          bloque:"creacion",
          duracion_min:timer.minutosTranscurridos(),
          datos:{ tarjeta_id:sel.id, cat:sel.cat, titulo:sel.titulo, prompt:sel.prompt, resultado },
        });
        actualizarRegistroLocal("creacion", res.registro);
        cerrarRutinaModal();
      }catch(ex){
        err.textContent = ex.message || "No se pudo guardar."; err.classList.remove("hidden");
        b.disabled = false; b.textContent = "Marcar mente y creación lista";
      }
    };
    const desm = sec.querySelector("[data-rt-desmarcar]");
    if(desm) desm.onclick = async ()=>{
      try{ await apiRutina({ accion:"desmarcar", bloque:"creacion" }); actualizarRegistroLocal("creacion", null); cerrarRutinaModal(); }catch(_){}
    };
  }

  function renderModalOrden(inner, reg){
    const d = (reg && reg.datos) || {};
    const sugs = (RUTINA && Array.isArray(RUTINA.sugerenciasOrden) && RUTINA.sugerenciasOrden.length)
      ? RUTINA.sugerenciasOrden : ["Ordenar mi escritorio", "Arreglar mi cuarto", "Ayudar en la cocina"];
    let tareaSel = d.tarea || sugs[0];
    inner.innerHTML = "";
    const timer = montarTimerRutina(inner, 10);
    const sec = document.createElement("div");
    sec.innerHTML = `
      <p class="rtLbl">Elige tu aporte o tarea de orden</p>
      <div class="rtChips">
        ${sugs.map(s=>`<button type="button" class="rtChip" data-ord="${escapeHtml(s)}" aria-pressed="${s===tareaSel}">${escapeHtml(s)}</button>`).join("")}
      </div>
      <div class="rtField"><label>Otra tarea (opcional)</label><input class="rtInput" data-ord-otro maxlength="120" placeholder="ej: organizar mis libros" value="${sugs.includes(tareaSel) ? "" : escapeHtml(tareaSel)}"></div>
      <div class="rtField"><label>Nota breve (opcional)</label><input class="rtInput" data-ord-nota maxlength="200" placeholder="ej: dejé la mesa despejada y guardé los cables" value="${escapeHtml(d.nota || "")}"></div>
      <div class="rtErr hidden" data-rt-err></div>
      <div class="rtActions">
        <button type="button" class="go" data-rt-save>${reg ? "Actualizar aporte" : "Marcar aporte completado"}</button>
        ${reg ? `<button type="button" class="rtQuietBtn" data-rt-desmarcar>Desmarcar este bloque</button>` : ""}
      </div>
    `;
    inner.appendChild(sec);
    sec.querySelectorAll("[data-ord]").forEach(b=>b.onclick=()=>{
      tareaSel = b.dataset.ord;
      sec.querySelector("[data-ord-otro]").value = "";
      sec.querySelectorAll("[data-ord]").forEach(x=>x.setAttribute("aria-pressed", String(x === b)));
    });
    sec.querySelector("[data-rt-save]").onclick = async (e)=>{
      const otro = sec.querySelector("[data-ord-otro]").value.trim();
      const tarea = otro || tareaSel;
      const nota = sec.querySelector("[data-ord-nota]").value.trim();
      const err = sec.querySelector("[data-rt-err]");
      if(!tarea){ err.textContent = "Elige o escribe qué hiciste."; err.classList.remove("hidden"); return; }
      err.classList.add("hidden");
      const b = e.currentTarget; b.disabled = true; b.textContent = "Guardando…";
      try{
        const res = await apiRutina({
          accion:"completar",
          bloque:"orden",
          duracion_min:timer.minutosTranscurridos(),
          datos:{ tarea, nota },
        });
        actualizarRegistroLocal("orden", res.registro);
        cerrarRutinaModal();
      }catch(ex){
        err.textContent = ex.message || "No se pudo guardar."; err.classList.remove("hidden");
        b.disabled = false; b.textContent = "Marcar aporte completado";
      }
    };
    const desm = sec.querySelector("[data-rt-desmarcar]");
    if(desm) desm.onclick = async ()=>{
      try{ await apiRutina({ accion:"desmarcar", bloque:"orden" }); actualizarRegistroLocal("orden", null); cerrarRutinaModal(); }catch(_){}
    };
  }

  // ───────── repasar mis errores ─────────
  async function cargarErrores(){
    const wrap=$("#erroresWrap"); if(!wrap) return;
    wrap.classList.add("hidden"); MIS_ERRORES=[];
    if(!SESION || SESION.id==null) return;
    try{
      const r=await fetch(API_ERRORES,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"listar",usuario_id:SESION.id})});
      const d=await r.json().catch(()=>null);
      MIS_ERRORES=(d&&Array.isArray(d.errores))?d.errores:[];
    }catch(e){ MIS_ERRORES=[]; }
    if(MIS_ERRORES.length){ actualizarErrSub(); wrap.classList.remove("hidden"); }
  }
  function actualizarErrSub(){
    const n=MIS_ERRORES.length;
    $("#errSub").textContent = `${n} ${n===1?"pregunta":"preguntas"} para repasar`;
  }
  $("#btnErrores").onclick = ()=>{
    renderErrores();
    $("#paneMaterias").classList.add("hidden"); $("#paneTemas").classList.add("hidden");
    $("#paneErrores").classList.remove("hidden"); window.scrollTo({top:0,behavior:"smooth"});
  };
  $("#btnBackErr").onclick = ()=>{ $("#paneErrores").classList.add("hidden"); verMaterias(); };

  // ★ 2026-11-12 (MEJORAS 8): repasar = VOLVER A RESPONDER. Si acierta, el error se borra solo; si
  //   falla, ve cómo se resuelve y puede intentarlo otra vez. Antes solo se leía la respuesta y se
  //   tocaba "Ya lo entendí". Errores viejos sin opciones guardadas se muestran como antes.
  function barajarLocal(a){ a=a.slice(); for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
  function tarjetaRepaso(e, alAcertar){
    const opciones=Array.isArray(e.opciones)?e.opciones:[];
    const correcta=Number.isInteger(e.correcta)?e.correcta:-1;
    const card=document.createElement("div"); card.className="errItem";
    const meta=[e.materia,e.tema].filter(Boolean).map(escapeHtml).join(" · ");
    const explic=()=>e.explicacion?`<div class="errExp"><b>${e.numerica?"Cómo se resuelve:":"Para recordar:"}</b> ${escapeHtml(e.explicacion)}</div>`:``;
    const pintar=()=>{
      const orden=barajarLocal(opciones.map((o,i)=>({o,i})));   // otro orden: que no responda de memoria la posición
      card.innerHTML=`${meta?`<p class="errMeta">${meta}</p>`:``}
        <p class="errQ">${escapeHtml(e.pregunta||"")}</p>
        ${figuraHTML(e.figura)}
        <div class="opts">${orden.map(x=>`<button class="opt" data-i="${x.i}"><span>${escapeHtml(x.o)}</span></button>`).join("")}</div>
        <div class="errRes"></div>`;
      const btns=[...card.querySelectorAll(".opt")];
      btns.forEach(b=>b.onclick=()=>{
        const j=Number(b.dataset.i);
        btns.forEach(x=>{ x.disabled=true; if(Number(x.dataset.i)===correcta) x.classList.add("ok"); });
        const out=card.querySelector(".errRes");
        if(j===correcta){
          out.innerHTML=`<p class="errBien">¡Bien! Esta ya la dominas.</p>`;
          setTimeout(()=>alAcertar(card), 900);
        }else{
          b.classList.add("bad");
          out.innerHTML=explic()+`<button class="errListo" type="button">Intentar de nuevo</button>`;
          out.querySelector(".errListo").onclick=pintar;
        }
      });
    };
    if(opciones.length>=2 && correcta>=0 && correcta<opciones.length) pintar();
    else{
      card.innerHTML=`${meta?`<p class="errMeta">${meta}</p>`:``}
        <p class="errQ">${escapeHtml(e.pregunta||"")}</p>
        ${figuraHTML(e.figura)}
        ${explic()}
        <button class="errListo">Ya lo entendí</button>`;
      card.querySelector(".errListo").onclick=()=>alAcertar(card);
    }
    return card;
  }
  function renderErrores(){
    const cont=$("#erroresList"); cont.innerHTML="";
    if(!MIS_ERRORES.length){ cont.appendChild(vacio("No tienes errores para repasar.")); return; }
    MIS_ERRORES.forEach(e=>cont.appendChild(tarjetaRepaso(e, (card)=>resolverError(e, card))));
  }
  // el repaso al final del quiz no conoce el id del error: lo busca por la pregunta (ya guardado)
  function resolverErrorPorPregunta(pregunta){
    const e=MIS_ERRORES.find(x=>x.pregunta===pregunta);
    if(!e || !SESION) return;
    try{ fetch(API_ERRORES,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"resolver",usuario_id:SESION.id,id:e.id})}).catch(()=>{}); }catch(_){}
    MIS_ERRORES=MIS_ERRORES.filter(x=>x.id!==e.id);
    if(MIS_ERRORES.length) actualizarErrSub(); else { const w=$("#erroresWrap"); if(w) w.classList.add("hidden"); }
  }
  async function resolverError(e, card){
    card.style.opacity=".5";
    try{ await fetch(API_ERRORES,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"resolver",usuario_id:SESION.id,id:e.id})}); }catch(_){}
    MIS_ERRORES=MIS_ERRORES.filter(x=>x.id!==e.id); card.remove();
    if(!MIS_ERRORES.length){
      $("#erroresList").innerHTML=""; $("#erroresList").appendChild(vacio("Repasaste todos tus errores."));
      $("#erroresWrap").classList.add("hidden");
    }else actualizarErrSub();
  }
  // guarda las preguntas que la niña falló en un quiz (para repasarlas luego).
  async function guardarErrores(fallidas, meta){
    if(!SESION || SESION.id==null || !fallidas.length) return;
    const matBase = (meta&&meta.materia)||null;
    const materia = matBase;
    const numerica = esNumerica(matBase||"") || esNumerica((meta&&meta.tema)||"");
    const errores = fallidas.map(f=>({
      materia, tema:(meta&&meta.tema)||null, grado:(meta&&meta.grado)||null,
      pregunta:f.pregunta, opciones:f.opciones, correcta:f.correcta, elegida:f.elegida,
      explicacion:f.explicacion||"", figura:f.figura||"", numerica
    }));
    try{ await fetch(API_ERRORES,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"guardar",usuario_id:SESION.id,errores})}); }catch(_){}
  }

  // ───────── progreso por tema (ruta de aprendizaje) ─────────
  async function cargarProgreso(){
    PROGRESO = new Map();
    if(!SESION || SESION.id==null){ return; }
    try{
      const r=await fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"resumen",usuario_id:SESION.id})});
      const d=await r.json().catch(()=>null);
      let prog=(d&&Array.isArray(d.progreso))?d.progreso:null;
      if(prog) store.set("progreso_cache",{ uid:SESION.id, prog });
      else { const c=store.get("progreso_cache"); prog=(c && c.uid===SESION.id) ? c.prog : []; }
      prog.forEach(row=>{
        PROGRESO.set(norm(row.materia||"")+"|"+norm(row.tema||""),
          { modos:new Set(row.modos||[]), quizMejor:(typeof row.quizMejor==="number"?row.quizMejor:null), dominado:!!row.dominado });
      });
    }catch(e){
      PROGRESO=new Map();
      const c=store.get("progreso_cache");   // sin conexión: el último progreso guardado
      if(c && c.uid===SESION.id) (c.prog||[]).forEach(row=>PROGRESO.set(norm(row.materia||"")+"|"+norm(row.tema||""),
        { modos:new Set(row.modos||[]), quizMejor:(typeof row.quizMejor==="number"?row.quizMejor:null), dominado:!!row.dominado }));
    }
    repintarProgreso();
  }
  // registra que el niño hizo una actividad; actualiza PROGRESO al instante + guarda (fire-and-forget)

  function registrarActividad(meta, modo, extra){
    if(!SESION || SESION.id==null) return;
    const mat=(meta&&meta.materia)||null, tema=(meta&&meta.tema)||null;
    if(!tema) return;
    const key=norm(mat||"")+"|"+norm(tema);
    let p=PROGRESO.get(key); if(!p){ p={modos:new Set(),quizMejor:null,dominado:false}; PROGRESO.set(key,p); }
    p.modos.add(modo);
    if(modo==="quiz" && extra && Number.isInteger(extra.total) && extra.total>0 && Number.isInteger(extra.aciertos)){
      const v=extra.aciertos/extra.total; if(p.quizMejor==null || v>p.quizMejor) p.quizMejor=v;
      if(v>=.8 && extra.total>=MIN_PREG_DOMINIO) p.dominado=true;
    }
    repintarProgreso();
    cumplirMisionFamilia(mat, tema);
    const body={accion:"guardar",usuario_id:SESION.id,materia:mat,tema,grado:(meta&&meta.grado)||gradoActivo(),modo};
    if(modo==="quiz" && extra){ body.aciertos=extra.aciertos; body.total=extra.total; }
    try{ fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}); }catch(_){}
  }
  // ───────── panel de padres: tiempo REAL de estudio y uso de la app (2026-10-29) ─────────
  // Cada actividad en pantalla es una "sesión de estudio": cuenta segundos solo con la app VISIBLE
  // y con algún toque/scroll en los últimos 2 minutos (un teléfono olvidado con el quiz abierto no
  // suma), cuántas respuestas reveló, cuántas pistas abrió y cuántas preguntas del quiz contestó.
  // Se envía al salir de la actividad (otra actividad, Atrás, otra pestaña, app en segundo plano).
  // Tabla `estudio` (supabase-panel-padres.sql). Nunca bloquea ni rompe la app.
  // ★ 2026-11-12: una actividad = UNA fila en `estudio`, aunque la pantalla se apague o cambie de app.
  //   Antes, al pasar a segundo plano se cerraba la sesión y al volver se abría otra con los contadores
  //   en cero: un quiz quedaba partido en 5-12 filas y Familia decía "empezó un quiz y no lo terminó".
  //   Ahora cada actividad lleva un `sid`; al ir a segundo plano se ENVÍA lo acumulado (sin cerrar) y al
  //   volver se sigue con los mismos contadores. El servidor actualiza la fila de ese sid.
  let ESTUDIO=null, ESTUDIO_TICK=null, ULTIMO_TOQUE=Date.now();
  ["pointerdown","keydown","scroll","touchstart"].forEach(ev=>document.addEventListener(ev,()=>{ ULTIMO_TOQUE=Date.now(); },{passive:true,capture:true}));
  function nuevoSid(){
    try{ if(window.crypto && crypto.randomUUID) return crypto.randomUUID(); }catch(_){}
    return Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,12);
  }
  function estudioReloj(){
    if(ESTUDIO_TICK) clearInterval(ESTUDIO_TICK);
    ULTIMO_TOQUE=Date.now();
    ESTUDIO_TICK=setInterval(()=>{
      if(ESTUDIO && !document.hidden && Date.now()-ULTIMO_TOQUE < 120000) ESTUDIO.ms+=5000;
    },5000);
  }
  function estudioPararReloj(){ if(ESTUDIO_TICK){ clearInterval(ESTUDIO_TICK); ESTUDIO_TICK=null; } }
  function estudioIniciar(meta, modo, d){
    estudioCerrar();
    if(!SESION || SESION.id==null || MODO_LAB || !meta || !meta.tema) return;
    const items=(d && (d.preguntas||d.ejercicios||[]).length) || null;
    ESTUDIO={ sid:nuevoSid(), materia:meta.materia||null, tema:meta.tema, modo, items,
      fuente: (d && d.curado) ? "guia" : "ia",
      ms:0, revelados:0, pistas:0, respondidas:0, aciertos:null, total:null };
    estudioReloj();
  }
  function estudioCuenta(campo, delta){ if(ESTUDIO && campo in ESTUDIO) ESTUDIO[campo]=Math.max(0, ESTUDIO[campo]+(delta||1)); }
  // manda el estado ACUMULADO de la actividad (idempotente: el servidor pisa la fila de ese sid).
  // fin=true → la actividad terminó (sirve al servidor si todavía no existe la columna sid).
  function estudioEnviar(e, fin){
    if(!e || !SESION || SESION.id==null) return;
    const segundos=Math.min(7200, Math.round(e.ms/1000));
    if(segundos<5) return;   // abrir y salir al instante no es estudiar
    const body={ accion:"estudio", usuario_id:SESION.id, sid:e.sid, fin:!!fin, materia:e.materia, tema:e.tema, modo:e.modo, fuente:e.fuente,
      segundos, items:e.items, revelados:e.revelados, pistas:e.pistas, respondidas:e.respondidas, aciertos:e.aciertos, total:e.total };
    // keepalive: el envío sobrevive aunque la app se cierre o pase a segundo plano
    try{ fetch(API_ACTIVIDAD,{method:"POST",keepalive:true,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).catch(()=>{}); }catch(_){}
  }
  function estudioCerrar(){
    estudioPararReloj();
    const e=ESTUDIO; ESTUDIO=null;
    estudioEnviar(e, true);
    return e;
  }
  // segundo plano: se guarda lo acumulado (iOS puede matar la app ahí) SIN cerrar; al volver sigue igual
  document.addEventListener("visibilitychange",()=>{
    if(!ESTUDIO) return;
    if(document.hidden){ estudioPararReloj(); estudioEnviar(ESTUDIO, false); }
    else if(!ESTUDIO_TICK) estudioReloj();
  });
  window.addEventListener("pagehide",()=>{ if(ESTUDIO){ estudioPararReloj(); estudioEnviar(ESTUDIO, false); } });
  window.addEventListener("pageshow",(ev)=>{ if(ev.persisted && ESTUDIO && !ESTUDIO_TICK) estudioReloj(); });
  // Aperturas: cada vez que abre Chispa o vuelve después de 20+ minutos (tabla `aperturas`).
  function registrarApertura(){
    if(!SESION || SESION.id==null || MODO_LAB) return;
    const ult=Number(store.get("ult_apertura"))||0;
    if(Date.now()-ult < 20*60000) return;
    store.set("ult_apertura", Date.now());
    try{ fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"abrir", usuario_id:SESION.id})}).catch(()=>{}); }catch(_){}
  }
  document.addEventListener("visibilitychange",()=>{ if(!document.hidden) registrarApertura(); });

  // marca ✓ (hecho) / ⭐ (dominado ≥80%) en los chips del panel abierto
  // ★ 2026-11-12 (MEJORAS 10): cada tema muestra su estado en palabras (antes, un ícono chico sin
  //   texto). Sin etiqueta = no lo ha tocado (poner "Nuevo" en todos era ruido). "Material nuevo"
  //   = el profesor subió algo a ese tema.
  let NOVEDAD_TEMAS=new Set();   // temas con material nuevo de la materia abierta (se toma al abrirla)
  function marcarChips(){
    const mat=(materiaSel&&materiaSel.nombre)||"";
    $("#grupos").querySelectorAll(".temaRow").forEach(row=>{
      const tema=row.dataset.tema||"";
      const st=row.querySelector(".temaState"); if(!st) return;
      const e=estadoTema(mat, tema), q=e.p && typeof e.p.quizMejor==="number" ? Math.round(e.p.quizMejor*100) : null;
      let txt="", cls="", lbl="";
      if(e.clave==="dominado"){ txt="Dominado"; cls="dom"; lbl="Tema dominado"; }
      else if(e.clave==="practicado"){ txt= q!=null ? `Quiz ${q}%` : "Practicado"; cls= q!=null && q<60 ? "bajo" : "prac"; lbl= q!=null ? `Mejor quiz: ${q}%` : "Ya lo practicaste"; }
      else if(e.clave==="empezado"){ txt="Empezado"; cls="emp"; lbl="Leíste el resumen"; }
      else if(NOVEDAD_TEMAS.has(norm(tema))){ txt="Material nuevo"; cls="nov"; lbl="El profesor subió material nuevo"; }
      if(txt && NOVEDAD_TEMAS.has(norm(tema)) && e.clave!=="nuevo") lbl+=" · hay material nuevo";
      if(!txt && temaTieneGuia(mat, tema)){ st.className="temaState"; st.innerHTML=ICON_GUIA; st.title="Tiene guía revisada"; st.setAttribute("aria-label","Tiene guía revisada"); return; }
      st.className="temaState"+(cls?" ts-"+cls:"");
      st.innerHTML= txt ? escapeHtml(txt) : "";
      if(lbl){ st.title=lbl; st.setAttribute("aria-label",lbl); } else { st.removeAttribute("title"); st.removeAttribute("aria-label"); }
    });
  }
  function repintarProgreso(){
    if($("#paneTemas") && !$("#paneTemas").classList.contains("hidden")){ pintarModos(); marcarChips(); pintarAcciones(); }
    // refresca protagonista + estados de las tarjetas de materia
    if($("#gridMaterias") && SESION && SESION.materias && SESION.materias.length){
      const lista=SESION.materias;
      const sub=$("#materiasSub"); if(sub){ sub.innerHTML=resumenMaterias(lista); }
      pintarDestacadaMateria(lista); pintarSegMaterias(lista); pintarGridMaterias(lista);
    }
  }

  // grilla de materias (sirve para las actuales y para las del próximo año)
  // progreso REAL de una materia actual: temas practicados / temas practicables.
  // Devuelve null si no aplica (próximo año / Cumbre no tienen temas practicables acá).
  // ★ 2026-11-12 (MEJORAS 4): UNA sola definición de estado por tema, usada en TODA la app.
  //   Antes había tres cuentas distintas: Materias contaba un tema con solo abrir el resumen,
  //   "dominados" era cualquier quiz ≥80% (aunque fuera de 3 preguntas y de materias que ya no
  //   están en el aula) y la ruta sugerida usaba otra mezcla.
  //   nuevo → nada · empezado → solo leyó el resumen · practicado → práctica, quiz o simulacro ·
  //   dominado → algún quiz ≥80% con 5+ preguntas.
  const MIN_PREG_DOMINIO=5;
  const PESO_ESTADO={ nuevo:0, empezado:.25, practicado:.6, dominado:1 };   // para la barra de avance
  function estadoTema(materia, tema){
    const p=PROGRESO.get(norm(materia)+"|"+norm(tema));
    if(!p || !p.modos || !p.modos.size) return { clave:"nuevo", p:null };
    if(p.dominado) return { clave:"dominado", p };
    if(p.modos.has("retos") || p.modos.has("quiz") || p.modos.has("examen")) return { clave:"practicado", p };
    return { clave:"empezado", p };
  }
  // Progreso de una materia, contado SOLO sobre los temas que hoy tiene el aula.
  function progresoMateria(m){
    const temas=temasPracticables(m), total=temas.length;
    if(!total) return null;
    const c={ nuevo:0, empezado:0, practicado:0, dominado:0 }; let peso=0;
    temas.forEach(t=>{ const e=estadoTema(m.nombre, t.seccion).clave; c[e]++; peso+=PESO_ESTADO[e]; });
    const tocados=total-c.nuevo;
    return { total, ...c, tocados, done:tocados, pct:Math.round(peso/total*100) };
  }
  // "2 de 8 dominados" si ya domina alguno; si no, "3 de 8 empezados"
  function textoProgreso(p){
    if(!p) return "";
    return p.dominado ? `${p.dominado} de ${p.total} dominados` : `${p.tocados} de ${p.total} empezados`;
  }
  // Estado de una materia por su progreso real: "progreso" (empezada, sin terminar),
  // "completada" (todos los temas) o "disponible" (sin empezar / sin temas practicables).
  function estadoMateria(m){
    const p = progresoMateria(m);
    if(!p) return { tipo:"disponible", p:null };
    if(p.dominado>=p.total) return { tipo:"completada", p };
    if(p.done>0) return { tipo:"progreso", p };
    return { tipo:"disponible", p };
  }
  // Orden útil: en progreso (más avanzada primero) → disponibles → completadas.
  // Dentro de cada grupo, alfabético. La última usada ya va de protagonista arriba.
  function ordenarMaterias(lista){
    const rank = { progreso:0, disponible:1, completada:2 };
    const nom = m => capMateria(limpiaNombreMateria(m.nombre));
    return lista.map(m=>({ m, e:estadoMateria(m) })).sort((a,b)=>{
      if(rank[a.e.tipo]!==rank[b.e.tipo]) return rank[a.e.tipo]-rank[b.e.tipo];
      if(a.e.tipo==="progreso") return b.e.p.pct - a.e.p.pct;
      return nom(a.m).localeCompare(nom(b.m),"es");
    }).map(x=>x.m);
  }
  const M2_CHECK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
  // Tarjeta de materia (Chispa 2.0) CON ESTADO: ícono 3D integrado (halo pastel + sombra) +
  // nombre en caso título + estado (barra de progreso / "Lista para empezar" / "Materia completada").
  // Sin barras vacías: la materia no empezada muestra texto, no una barra al 0%.
  function gridMaterias(lista){
    const g = $("#gridMaterias"); g.innerHTML="";
    if(!lista.length){ const e=document.createElement("p"); e.className="m2Empty"; e.textContent="No hay materias para mostrar."; g.appendChild(e); return; }
    lista.forEach(m=>{
      const vis = homeMateriaVisual(m.nombre), e = estadoMateria(m);
      const b=document.createElement("button"); b.className="m2Card m2Card--"+e.tipo;
      b.style.setProperty("--c", vis.color);
      const nuevo = (m.id!=null && NOVEDADES[m.id]);
      const esquina = nuevo ? `<span class="m2New">Nuevo</span>`
        : `<svg class="m2CardChev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>`;
      let estado;
      if(e.tipo==="progreso") estado = `<small>${textoProgreso(e.p)}</small><span class="m2CardBar"><i style="width:${e.p.pct}%"></i></span>`;
      else if(e.tipo==="completada") estado = `<small class="m2Done">${M2_CHECK}Materia completada</small>`;
      else estado = "";   // "Lista para empezar" se repetía en 13 de 14 tarjetas: no decía nada
      b.innerHTML=`${esquina}<span class="m2CardIcon" style="--c:${vis.color}">${svgMateria(vis.key)}</span>`
        + `<b>${escapeHtml(capMateria(limpiaNombreMateria(m.nombre)))}</b>${estado}`;
      b.onclick=()=>abrirMateria(m);
      g.appendChild(b);
    });
  }
  // ── Materias: protagonista + segmentado ──
  // ★ EL DEFAULT ES "todas" — NO VOLVER A "progreso" (materias nuevas invisibles, 2026-09) ★
  // El filtro "En progreso" descarta toda materia con avance 0, y una materia RECIEN ASIGNADA
  // por el colegio tiene avance 0. Al empezar el año escolar eso dejaba a la niña viendo solo
  // las materias del curso ANTERIOR (las unicas con progreso) y las nuevas escondidas detras
  // del chip "Todas". Peor: matSegUser no se persiste, asi que volvia a "En progreso" en CADA
  // apertura de la app. Sintoma reportado: "las materias ya estan asignadas en el aula virtual,
  // por que no salen en Chispa?". El orden de ordenarMaterias() ya pone las empezadas primero,
  // asi que arrancar en "todas" no pierde nada y no esconde nada.
  let matSeg = "todas";      // segmento activo del grid ("progreso" | "todas")
  let matSegUser = false;    // ¿el usuario tocó el segmentado? (si no, se queda en el default)
  // Elige la materia protagonista: la EMPEZADA más avanzada. Si ninguna está empezada, null
  // (se muestra "Elige una materia para empezar" — sin inventar recomendaciones, pedido del user).
  function materiaDestacadaElegir(lista){
    const conProg = lista.map(m=>({m,p:progresoMateria(m)})).filter(x=>x.p&&x.p.tocados>0&&x.p.dominado<x.p.total).sort((a,b)=>b.p.pct-a.p.pct);
    return conProg.length ? conProg[0].m : null;
  }
  function pintarDestacadaMateria(lista){
    const cont=$("#materiaDestacada"); if(!cont) return; cont.innerHTML="";
    const m=materiaDestacadaElegir(lista);
    if(!m){ cont.innerHTML=`<div class="m2Destacada--vacia"><p>Elige una materia para empezar.</p></div>`; return; }
    const vis=homeMateriaVisual(m.nombre), p=progresoMateria(m), nombre=capMateria(limpiaNombreMateria(m.nombre));
    const b=document.createElement("button"); b.type="button"; b.className="h3ContinuePrimary";
    b.style.setProperty("--subject",vis.color); b.dataset.subjectKind=vis.key;
    b.innerHTML=`${homeMarcaMateria(m.nombre,"h3ContinueIcon")}<span class="h3ContinueCopy"><small>Continúa donde lo dejaste</small><b>${escapeHtml(nombre)}</b><span>${p?(textoProgreso(p)+(p.dominado&&p.tocados>p.dominado?` · ${p.tocados-p.dominado} en curso`:"")):"Materia disponible"}</span>${p?`<i><em style="width:${p.pct}%"></em></i>`:""}</span><span class="h3ContinueAction">Continuar ${homeIcono("flecha")}</span>`;
    b.onclick=()=>irAPractica(m.nombre); cont.appendChild(b);
  }
  function pintarSegMaterias(lista){
    const cont=$("#materiasSeg"); if(!cont) return;
    const enProg = lista.filter(m=>estadoMateria(m).tipo==="progreso").length;
    // con 0 o 1 empezada el filtro no aporta: esa única ya está arriba en "Continúa donde lo dejaste"
    if(enProg<2){ matSeg="todas"; cont.classList.add("hidden"); cont.innerHTML=""; return; }
    if(!matSegUser) matSeg = "todas";      // sin eleccion explicita, NUNCA esconder materias
    cont.classList.remove("hidden");
    cont.innerHTML=`<button class="chip" type="button" data-seg="progreso" aria-pressed="${matSeg==='progreso'}">En progreso</button>`
      + `<button class="chip" type="button" data-seg="todas" aria-pressed="${matSeg==='todas'}">Todas</button>`;
    cont.querySelectorAll(".chip").forEach(c=>c.onclick=()=>{
      matSegUser=true; matSeg=c.dataset.seg;
      cont.querySelectorAll(".chip").forEach(x=>x.setAttribute("aria-pressed",String(x===c)));
      pintarGridMaterias(lista);
    });
  }
  function pintarGridMaterias(lista){
    const sub = (matSeg==="progreso") ? lista.filter(m=>estadoMateria(m).tipo==="progreso") : ordenarMaterias(lista);
    gridMaterias(sub);
  }
  // Línea de contexto del encabezado: dato real y tranquilo (sin chips). "N en progreso" en acento.
  function resumenMaterias(lista){
    const n = lista.length;
    if(!n) return "";
    const enProg = lista.filter(m=>estadoMateria(m).tipo==="progreso").length;
    if(!enProg) return `${n} ${n===1?"materia":"materias"}`;
    const disp = n - enProg;
    return `<b>${enProg} en progreso</b> · ${disp} ${disp===1?"disponible":"disponibles"}`;
  }
  // Muestra/oculta la tarjeta protagonista y el segmentado (no aplican en Camino B).
  function verDestacadoMaterias(ver){
    const d=$("#materiaDestacada"), s=$("#materiasSeg");
    if(d){ d.classList.toggle("hidden", !ver); if(!ver) d.innerHTML=""; }
    if(s && !ver){ s.classList.add("hidden"); s.innerHTML=""; }
  }
  function pintarMaterias(){
    $("#erroresWrap").classList.toggle("hidden", !MIS_ERRORES.length);
    $("#materiasHead").textContent = "Tus materias";
    const lista = SESION.materias||[];
    const sub=$("#materiasSub"); sub.innerHTML = resumenMaterias(lista); sub.classList.toggle("hidden", !sub.innerHTML);
    verDestacadoMaterias(true);
    pintarDestacadaMateria(lista);
    pintarSegMaterias(lista);
    pintarGridMaterias(lista);
  }

  function verMaterias(){ $("#paneTemas").classList.add("hidden"); $("#paneErrores").classList.add("hidden"); $("#paneMaterias").classList.remove("hidden"); }

  $("#btnBack").onclick = async ()=>{
    if(wizPaso===3 && !(await puedeSalirDelQuiz())) return;
    if(wizPaso===3){ $("#results").innerHTML=""; mostrarPaso(2); return; }   // resultados → actividad
    if(wizPaso===2){ mostrarPaso(1); return; }                                // actividad → tema
    temaSel=null; $("#results").innerHTML=""; fotos=[]; pintarFotos(); limpiarRefuerzo(); verMaterias();  // tema → materias
  };

  function abrirMateria(m){
    materiaSel=m; temaSel=null; lapsoSel=null; clearOtro(); $("#results").innerHTML="";
    fotos=[]; pintarFotos();
    NOVEDAD_TEMAS=new Set(m.id!=null && NOVEDADES[m.id] ? NOVEDADES[m.id].map(it=>norm(it.tema)) : []);   // antes de marcarlas vistas
    marcarAulaVista(m);   // abrirla marca las novedades 🆕 como vistas
    // banner de refuerzo: solo si esta materia es la de la nota floja
    if(REFUERZO && norm(m.nombre)!==norm(REFUERZO.materia||"")) limpiarRefuerzo();
    else pintarRefuerzoBanner();
    $("#pasoFotos").classList.remove("hidden");
    lapsoMap = construirLapsoMap(m);
    const temas = temasPracticables(m);
    $("#sinTemas").classList.toggle("hidden", temas.length>0);
    pintarGrupos(temas);
    setModo("resumen");   // al abrir (sin tema) se preselecciona el primer modo
    checkReady();
    $("#paneMaterias").classList.add("hidden"); $("#paneTemas").classList.remove("hidden");
    mostrarPaso(1);
  }

  function abrevLapso(name){ const o=ordenLapso(name); return o===1?"1er":o===2?"2do":o===3?"3er":(name?"Otros":"Temas"); }
  function tituloLapso(name){ return name ? name.charAt(0).toUpperCase()+name.slice(1).toLowerCase() : "Temas"; }

  // quita emojis (algunas secciones de Moodle los traen en el título) y "des-grita" lo que viene
  // TODO en mayúsculas a frase; respeta lo que ya está en mezcla.
  function sinEmojis(s){ return (s||"").replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{2122}\u{2139}]/gu,"").replace(/\s{2,}/g," ").trim(); }
  function capFrase(s){ s=sinEmojis(s); if(!s) return s;
    return (s===s.toLocaleUpperCase()) ? s.charAt(0).toLocaleUpperCase()+s.slice(1).toLocaleLowerCase() : s; }
  function mkTemaRow(t){
    const row=document.createElement("button"); row.type="button"; row.className="temaRow"; row.setAttribute("aria-pressed","false");
    row.dataset.tema=t.key;
    row.innerHTML=`<i class="temaRadio" aria-hidden="true"></i><b>${escapeHtml(capFrase(t.title))}</b><span class="temaState"></span>`;
    row.onclick=()=>{ temaSel=(temaSel===t.key)?null:t.key; clearOtro(); alSeleccionarTema(); };
    return row;
  }

  // grupos: [{lapso, temas:[{title,key}]}] ya ordenados. Barra de lapsos (reusa .hoSel/.hoDia de Mi
  // horario) solo si hay ≥2 lapsos; abajo, la lista de temas del lapso activo. Antes: acordeón + chips.
  function pintarTemas(grupos){
    const cont = $("#grupos"); cont.innerHTML="";
    grupos = (grupos||[]).filter(g=>g.temas && g.temas.length);
    if(!grupos.length) return;
    const keys = grupos.map((g,i)=> g.lapso || ("g"+i));
    if(lapsoSel==null || !keys.includes(lapsoSel)) lapsoSel = keys[0];
    const conBarra = grupos.length>=2;
    if(conBarra){
      const sel=document.createElement("div"); sel.className="hoSel";
      sel.style.gridTemplateColumns=`repeat(${grupos.length},minmax(0,1fr))`;
      sel.setAttribute("role","group"); sel.setAttribute("aria-label","Elegir lapso");
      grupos.forEach((g,i)=>{
        const on=keys[i]===lapsoSel;
        const b=document.createElement("button"); b.type="button";
        b.className="hoDia"+(on?" is-sel":""); b.setAttribute("aria-pressed",String(on));
        b.innerHTML=`<span class="hoAbr">${escapeHtml(abrevLapso(g.lapso))}</span>`;
        b.onclick=()=>{ lapsoSel=keys[i]; pintarTemas(grupos); };
        sel.appendChild(b);
      });
      cont.appendChild(sel);
    }
    const activa = grupos[Math.max(0, keys.indexOf(lapsoSel))];
    if(conBarra){
      const head=document.createElement("div"); head.className="hoHead";
      const n=activa.temas.length;
      head.innerHTML=`<h3>${escapeHtml(tituloLapso(activa.lapso))}</h3><span>${n} ${n===1?"tema":"temas"}</span>`;
      cont.appendChild(head);
    }
    const panel=document.createElement("div"); panel.className="modosPanel";   // mismo envoltorio que el Paso 2
    const lista=document.createElement("div"); lista.className="temaList";
    const filas=activa.temas.map(t=>mkTemaRow(t));
    const nMas=filas.length-4;   // >4 temas por lapso → desplegable "Ver N más" (reusa agColapsable)
    agColapsable(lista, filas, 4, `Ver ${nMas} ${nMas===1?"tema más":"temas más"}`);
    panel.appendChild(lista); cont.appendChild(panel);
    marcarChips(); pintarChips();
  }

  // temas de la materia actual, agrupados por lapso vía lapsoMap
  function pintarGrupos(temas){
    const map = new Map();
    (temas||[]).forEach(t=>{
      const lap = lapsoMap[norm(t.seccion)] || "Otros temas";
      if(!map.has(lap)) map.set(lap, []);
      map.get(lap).push({ title:t.seccion, key:t.seccion });
    });
    const orden = [...map.keys()].sort((a,b)=>ordenLapso(a)-ordenLapso(b));
    pintarTemas(orden.map(lap=>({ lapso:lap, temas:map.get(lap) })));
  }

  function pintarChips(){ $("#grupos").querySelectorAll(".temaRow").forEach(r=>{ const on=r.dataset.tema===temaSel; r.classList.toggle("is-sel",on); r.setAttribute("aria-pressed",String(on)); }); }

  // ───────── ruta de aprendizaje ─────────
  // Devuelve {modo, motivo} — motivo es el texto corto del badge.
  function pasoSugerido(materia, tema){
    const p = PROGRESO.get(norm(materia)+"|"+norm(tema));
    if(!p || !p.modos.size)        return { modo:"resumen", motivo:"Empieza aquí" };
    if(!p.modos.has("retos"))      return { modo:"retos",   motivo:"Te toca practicar" };
    if(!p.modos.has("quiz"))       return { modo:"quiz",    motivo:"Ponte a prueba" };
    if(!p.dominado)                 return (p.quizMejor ?? 0) >= 0.8
      ? { modo:"quiz", motivo:`Hazlo con ${MIN_PREG_DOMINIO} o más preguntas para dominarlo`, minCant:MIN_PREG_DOMINIO }
      : { modo:"quiz", motivo:"Repite y sube tu nota", minCant:MIN_PREG_DOMINIO };
    if(!p.modos.has("examen"))     return { modo:"examen",  motivo:"¡Listo para el examen!" };
    return { modo:"examen", motivo:"Tema dominado" };
  }
  // una fila del panel de actividades (Paso 2). Compartida por aula y Cumbre (cambia el onSel).
  function mkModoRow(mo, sel, onSel){
    const b=document.createElement("button"); b.type="button";
    b.className="modo"; b.dataset.modo=mo.id; b.setAttribute("aria-pressed", String(!!sel));
    b.innerHTML=`${modoIcono(mo.id, "pmIco")}`+
      `<span class="pmTxt"><span class="pmNom">${escapeHtml(mo.nombre)}</span><span class="pmDesc">${escapeHtml(mo.desc)}</span></span>`+
      `<span class="pmMark" aria-hidden="true">${sel?ICON_CHECK_SOLID:CHEV}</span>`;
    b.onclick=()=>onSel(mo.id);
    return b;
  }
  function setBtnGenTexto(txt){ const s=$("#btnGen span"); if(s) s.textContent=txt; }
  // encabezados del asistente (materia como eyebrow del paso 2, tema como título)
  function pintarWizHeaders(){
    const mat=(materiaSel&&materiaSel.nombre)||"";
    const matCap=capMateria(limpiaNombreMateria(mat));
    const tt=$("#temaTitulo"); if(tt) tt.textContent=matCap;
    const te=$("#temaEyebrow"); if(te) te.textContent="";
    const ae=$("#actEyebrow"); if(ae) ae.textContent=matCap;
    const at=$("#actTitulo"); if(at) at.textContent=capFrase(temaActual())||"";
  }
  // muestra el paso n del asistente (1 tema · 2 actividad · 3 resultados) y ajusta el back
  function mostrarPaso(n){
    wizPaso=n;
    if(n!==3){ estudioCerrar(); quizModo(null); }   // dejó la actividad (Atrás / otra actividad)
    $("#wizTema").classList.toggle("hidden", n!==1);
    $("#wizActividad").classList.toggle("hidden", n!==2);
    const res=$("#results"); if(res) res.classList.toggle("hidden", n!==3);
    const bt=$("#backTxt"); if(bt) bt.textContent=(n===1?"Materias":"Atrás");
    if(n===2){ const bg=$("#btnGen"); if(bg) bg.disabled=false; }   // reactivar el botón al volver de resultados
    pintarWizHeaders();
    window.scrollTo({top:0,behavior:"smooth"});
  }
  function pintarModos(){
    const cont=$("#modos"); cont.innerHTML="";
    MODOS.forEach((mo)=>cont.appendChild(mkModoRow(mo, mo.id===modoSel, setModo)));
  }
  function setModo(id){
    modoSel = id;
    const mo = MODOS.find(m=>m.id===id) || MODOS[0];
    $("#pasoCantidad").classList.toggle("hidden", !mo.conteo);   // el resumen no lleva cantidad
    const cl=$("#countLbl"); if(cl) cl.textContent=preguntaCantidad(mo.id);
    pintarModos();
    pintarAcciones();   // ajusta los botones "Guía revisada" / "Con IA" según el tema+modo
  }
  // al elegir un tema, recalcula el paso sugerido y lo preselecciona (chips)
  function alSeleccionarTema(){
    pintarChips(); checkReady();
    const tema=temaActual();
    if(tema) setModo(pasoSugerido((materiaSel&&materiaSel.nombre)||"", tema).modo);
    else pintarModos();
  }

  // el campo "datos clave" solo aparece cuando hay un tema libre escrito
  function toggleOtroDatos(){ const w=$("#otroDatosWrap"); if(w) w.classList.toggle("hidden", !$("#otro").value.trim()); }
  // limpia el tema libre y sus datos clave (al elegir un chip o cambiar de materia)
  function clearOtro(){ const o=$("#otro"); if(o) o.value=""; const d=$("#otroDatos"); if(d) d.value=""; toggleOtroDatos(); }
  $("#otro").addEventListener("input", ()=>{ if($("#otro").value.trim()){ temaSel=null; } toggleOtroDatos(); pintarChips(); checkReady(); pintarModos(); });
  $("#count").querySelectorAll("button").forEach(btn=>{
    btn.onclick=()=>{ cantidad=Number(btn.dataset.n); $("#count").querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b===btn))); };
  });

  function temaActual(){ return $("#otro").value.trim() || temaSel; }
  function checkReady(){ pintarAcciones(); const c=$("#btnContinuar"); if(c) c.disabled=!temaActual(); }

  // ───────── caché local (en el teléfono) ─────────
  // ───────── contenido curado (guía revisada por nosotros) ─────────
  // normaliza IGUAL que el servidor (herramientas/normcurado.mjs) para casar temas.
  function normCurado(s){
    return String(s||"").replace(/\b[1-6]\s*[GA]\b/gi," ")
      .normalize("NFD").replace(/[̀-ͯ]/g,"")
      .replace(/\s+/g," ").trim().toLowerCase();
  }
  let CURADO_INFO = {};              // grado -> { "mnorm||tnorm": [modos] }
  async function cargarCuradoInfo(grado){
    if(!grado || CURADO_INFO[grado]!==undefined) return;
    CURADO_INFO[grado] = {};         // marca "en curso" para no pedirlo dos veces
    try{
      const r = await fetch(API_CURADO_INFO,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({grado})});
      const d = await r.json(); CURADO_INFO[grado] = d.temas||{};
    }catch(_){ CURADO_INFO[grado] = {}; }
    repintarProgreso();              // repinta chips para mostrar el sello 📗
  }
  function modosCurados(mat, tema){
    const map = CURADO_INFO[gradoActivo()]||{};
    return map[`${normCurado(mat)}||${normCurado(tema)}`] || [];
  }
  function temaTieneGuia(mat, tema){ return modosCurados(mat, tema).length>0; }
  function temaModoCurado(){
    const mat=(materiaSel&&materiaSel.nombre)||""; const tema=temaActual();
    return !!tema && modosCurados(mat, tema).includes(modoSel);
  }
  // "vistos": firmas de items de la guía ya mostrados, para NO repetir (por tema+modo).
  const VISTOS_KEY = "curado_vistos_v1";
  function vistosKey(mat,tema,modo,grado){ return [normCurado(mat),normCurado(tema),modo,grado].join("|"); }
  function vistosDe(mat,tema,modo,grado){ const all=store.get(VISTOS_KEY)||{}; return all[vistosKey(mat,tema,modo,grado)]||[]; }
  function acumularVistos(mat,tema,modo,grado,d){
    const sigs=(d.preguntas||d.ejercicios||[]).map(x=>x&&x._sig).filter(Boolean);
    if(!sigs.length) return;
    const all=store.get(VISTOS_KEY)||{}; const k=vistosKey(mat,tema,modo,grado);
    const set=new Set(all[k]||[]); sigs.forEach(s=>set.add(s)); all[k]=[...set];
    store.set(VISTOS_KEY, all);
  }
  // "recientes": textos de los ejercicios/preguntas que la niña ACABA de ver (por
  // tema+modo, en memoria de la sesión). Se mandan a la IA en la próxima tanda para
  // que NO los repita — Gemini no recuerda entre llamadas: sin esto, pedir 5 y luego
  // 3 del mismo tema repetía ejercicios.
  const RECIENTES = new Map();
  function recKey(mat,tema,modo){ return [norm(mat),norm(tema),modo].join("|"); }
  function recientesDe(mat,tema,modo){ return RECIENTES.get(recKey(mat,tema,modo))||[]; }
  function acumularRecientes(mat,tema,modo,d){
    const items=(d.ejercicios||d.preguntas||[]).map(x=>x&&(x.enunciado||x.pregunta)).filter(Boolean);
    if(!items.length) return;
    const k=recKey(mat,tema,modo); const arr=RECIENTES.get(k)||[];
    for(const it of items) if(!arr.includes(it)) arr.push(it);
    RECIENTES.set(k, arr.slice(-20));   // solo lo más reciente
  }
  // muestra/oculta el botón "Guía revisada" y ajusta el de "Con IA" según el tema+modo
  function pintarAcciones(){
    const tema=temaActual();
    const btnGen=$("#btnGen"); if(!btnGen) return;
    const mo=MODOS.find(m=>m.id===modoSel)||MODOS[0];
    // el botón principal va por la ruta por defecto (guía si el tema+modo está curado, si no IA)
    const hayGuia = temaModoCurado() && !(fotos.length>0);
    setBtnGenTexto(mo.cta);
    btnGen.disabled = !tema;
    const btnIA=$("#btnIA"); if(btnIA) btnIA.classList.toggle("hidden", !(hayGuia && tema));
    // la explicación "¿cuál elijo?" solo tiene sentido cuando hay guía + IA
    const info=$("#accInfo"); if(info){ info.classList.toggle("hidden", !hayGuia); if(!hayGuia) info.open=false; }
  }

  // ───────── GENERAR ─────────
  $("#btnGen").onclick = ()=> generar();
  $("#btnIA").onclick  = ()=> generar({via:"ia"});
  $("#btnContinuar").onclick = ()=>{ if(temaActual()) mostrarPaso(2); };
  async function generar(opts){
    opts = opts||{};
    estudioCerrar();   // la actividad anterior termina acá (la espera de la IA no cuenta como estudio)
    const tema = temaActual(); if(!tema) return;
    const mo = MODOS.find(m=>m.id===modoSel) || MODOS[0];
    const esLibre = !!$("#otro").value.trim();
    const usaFotos = fotos.length>0;
    // dos caminos: "guia" (soloCurado, sin repetir) o "ia" (sinCurado).
    // Con fotos del cuaderno → siempre IA (son apuntes personales de la niña).
    let via = opts.via || (temaModoCurado() ? "guia" : "ia");
    if(usaFotos) via = "ia";
    const mat=(materiaSel&&materiaSel.nombre)||"General"; const gr=gradoActivo();
    // tema libre: pasamos "datos clave" como contexto para la IA (más fotos).
    const datosClave = ($("#otroDatos") && $("#otroDatos").value.trim()) || "";
    const contexto = esLibre ? { materia:mat, tema, resumen:datosClave, datosClave } : construirContexto(tema);
    ultimoContexto = contexto;

    const res=$("#results"), btnGen=$("#btnGen");
    if(btnGen) btnGen.disabled=true;
    let cool=0;
    res.innerHTML = vistaCargando(tema, mo, usaFotos);
    mostrarPaso(3);   // a la vista de resultados (arranca con el estado de carga)
    // 2026-11-12: los temas difíciles pueden tardar más de un minuto (la IA razona más). Se avisa para que no parezca colgada.
    const avisosEspera=[[20000,"Este tema necesita pensarse con calma. Ya casi…"],[50000,"Sigue trabajando: los temas difíciles pueden tardar hasta dos minutos."]]
      .map(([ms,txt])=>setTimeout(()=>{ const l=res.querySelector(".loading"); if(!l) return; let p=l.querySelector(".loadingMas"); if(!p){ p=document.createElement("p"); p.className="loadingMas"; l.appendChild(p); } p.textContent=txt; }, ms));
    try{
      const body = { materia:mat, tema, grado:gr, cantidad, contexto, modo:modoSel,
        token:(SESION && !SESION.aulaOff && SESION.token)||null, fotos,
        usuario_id:(SESION&&SESION.id)||null };
      if(via==="guia"){ body.soloCurado=true; body.vistos=vistosDe(mat,tema,modoSel,gr); }
      else {
        body.sinCurado=true; body.nocache=!!opts.nocache;
        // lo que acaba de ver en este tema+modo → la IA no lo repite (el server además
        // salta la lectura del caché para no servirle una tanda vieja con los mismos)
        if(modoSel!=="resumen"){
          const rec = recientesDe(mat,tema,modoSel);
          if(rec.length) body.recientes = rec.slice(-12);
        }
      }
      // refuerzo activo + fotos = son fotos del EXAMEN CORREGIDO (la IA ataca lo que falló)
      if(REFUERZO && usaFotos) body.examenFoto=true;
      const r = await fetch(API_GENERAR,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      let d;
      try { d = await r.json(); }
      catch(_){ throw new Error("El servidor tardó demasiado o se cayó. Prueba de nuevo en un momentico."); }
      if(d.error){ const er=new Error(d.error); er.code=d.code; er.retryAfter=d.retryAfter; throw er; }
      // el alumno ya gastó su presupuesto de IA del mes → seguir con guías/lo cacheado
      if(d.ia){ IA_ESTADO=d.ia; pintarEnergiaIA(); }   // refresca la batería de energía IA
      if(d.limiteIA){ renderLimite(res); return; }
      // guía agotada, o el tema no tiene guía → ofrecer seguir con IA
      if(d.sinItems || d.sinBanco){ renderHandoff(res, d); return; }
      if(via==="guia" && d.curado) acumularVistos(mat,tema,modoSel,gr,d);
      if(modoSel!=="resumen") acumularRecientes(mat,tema,modoSel,d);   // para que la próxima tanda no repita
      render(d);
    }catch(e){
      if(e.code===503 && !opts._retry){
        cool = -1;
        await new Promise(r=>setTimeout(r,1500));
        return generar({...opts,_retry:true});   // saturación transitoria: reintenta una vez
      }
      if(!e.code && (navigator.onLine===false || /failed to fetch|networkerror|load failed/i.test(String(e.message||"")))){
        const loc = modoSel==="resumen" ? resumenLocal(mat, tema) : null;
        if(loc){ render(loc); const b=document.createElement("div"); b.innerHTML=avisoBox("Sin conexión: es el resumen que guardaste la última vez que lo abriste."); res.insertBefore(b.firstChild, res.firstChild); return; }
        res.innerHTML = errBox("Sin conexión. Cuando vuelva la señal, intenta de nuevo.", modoSel==="resumen" ? "Este resumen todavía no lo habías abierto." : "Mientras tanto puedes repasar los resúmenes que ya abriste.");
        return;
      }
      if(e.code===429){
        cool = Math.min(Math.max(e.retryAfter||10, 5), 60);
        res.innerHTML = errBox(`Llegaste al límite gratis del momento. Espera ${cool} segundos y vuelve a intentar. ⏳`);
      }else{
        res.innerHTML = errBox("Uy, no llegó. Intenta otra vez en un momentico.", String(e.message||e));
      }
    }finally{ avisosEspera.forEach(clearTimeout); if(cool>0){ enfriar(btnGen, cool); } else if(cool===0){ pintarAcciones(); } }
  }
  // el alumno llegó a su tope diario de práctica con IA: mensaje amable (no queda
  // bloqueado — sigue teniendo las guías revisadas 📗 y todo lo que ya practicó; mañana
  // se le reinicia el cupo).
  function renderLimite(res){
    res.innerHTML="";
    const box=document.createElement("div"); box.className="handoff";
    box.innerHTML=`<p class="hoTit">Por hoy ya practicaste bastante con IA</p><p class="hoSub">¡Mañana tienes más! Mientras tanto puedes seguir con las Guías revisadas y con todo lo que ya practicaste.</p>`;
    res.appendChild(box);
    res.scrollIntoView({behavior:"smooth",block:"nearest"});
  }
  // guía agotada o tema sin guía: mensaje + botón para seguir con IA
  function renderHandoff(res, d){
    res.innerHTML="";
    const box=document.createElement("div"); box.className="handoff";
    const tit = d.sinBanco ? "Este tema todavía no tiene guía revisada" : "¡Completaste toda la guía revisada!";
    const sub = d.sinBanco ? "¿Quieres practicar con ejercicios generados por IA?" : "¿Quieres seguir practicando con ejercicios nuevos hechos por IA?";
    box.innerHTML=`<p class="hoTit">${tit}</p><p class="hoSub">${sub}</p>`;
    const b=document.createElement("button"); b.className="go"; b.textContent="Seguir con IA";
    b.onclick=()=>generar({via:"ia", nocache:true});
    box.appendChild(b); res.appendChild(box);
    res.scrollIntoView({behavior:"smooth",block:"nearest"});
  }

  // contexto real del tema (lo que la alumna está viendo)
  function construirContexto(tema){
    const t = (materiaSel.temas||[]).find(x=>x.seccion===tema);
    if(!t) return { materia:materiaSel.nombre, tema };
    const ignorar = new Set(["subsection","forum","label"]);
    const actividades = (t.modulos||[])
      .filter(m=>!ignorar.has(m.tipo))
      .map(m=>({
        nombre:m.nombre, tipo:m.tipo, descripcion:stripHtml(m.descripcionHtml),
        archivoUrl:(m.archivos && m.archivos[0] && m.archivos[0].url) || null,
        modificado:(m.archivos && m.archivos[0] && m.archivos[0].modificado) || null
      }));
    return {
      materia: materiaSel.nombre,
      lapso: lapsoMap[norm(tema)] || null,
      tema,
      resumen: stripHtml(t.resumenHtml),
      actividades
    };
  }

  // ───────── RENDER (despacha según el modo) ─────────
  let ultimoCurado=false, ultimoAgotado=false;   // para el botón "otros" (guía vs IA)
  function render(d){
    ultimoCurado = !!d.curado; ultimoAgotado = !!d.agotado; quizModo(null);
    const res=$("#results"); res.innerHTML="";
    const modo = d.modo || modoSel;
    renderBanner(res, d.fuentes, d.basadoEnMaterial, d.apuntes, d.curado, modo);
    const meta = { materia:d.materia, tema:d.tema, grado:gradoActivo() };
    estudioIniciar(meta, modo, d);   // panel de padres: tiempo real en esta actividad
    if(modo==="resumen"){      renderResumen(res, d); registrarActividad(meta, "resumen"); guardarResumenLocal(d); }
    else if(modo==="examen"){  renderExamen(res, d.preguntas||[], meta); renderOtros(res); }
    else if(modo==="quiz")     renderQuiz(res, d.preguntas||[], meta);   // "otros" se agrega al terminar
    else {                     renderRetos(res, d.ejercicios||[], meta); renderOtros(res); }
    if(modo!=="quiz"){ renderSiguientePaso(res, meta, modo); renderFooter(res); }   // el quiz cierra con su nota + mensaje
    res.scrollIntoView({behavior:"smooth",block:"nearest"});
  }

  function claveResumen(materia, tema){ return norm(materia||"")+"|"+norm(tema||""); }
  function guardarResumenLocal(d){
    if(!d || d.offline || !SESION) return;
    try{
      const l=(store.get("resumenes")||[]).filter(x=>x.k!==claveResumen(d.materia,d.tema));
      l.unshift({ k:claveResumen(d.materia,d.tema), uid:SESION.id, d });
      store.set("resumenes", l.slice(0,15));
    }catch(_){}
  }
  function resumenLocal(materia, tema){
    const x=(store.get("resumenes")||[]).find(r=>r.k===claveResumen(materia,tema) && SESION && r.uid===SESION.id);
    return x ? { ...x.d, offline:true } : null;
  }
  function renderBanner(res, fuentes, basado, apuntes, curado, modo){
    const pdfs = Array.isArray(fuentes) ? fuentes : [];
    const acts = (ultimoContexto && ultimoContexto.actividades) ? ultimoContexto.actividades : [];
    const apunte = apuntes ? `<li>+ tus apuntes del cuaderno</li>` : "";
    let html = "", esIA = !curado;
    if(curado){
      // banco preparado y revisado por nosotros: se aclara su origen (base sólida) como señal de confianza
      const items = pdfs.slice(0,4).map(f=>`<li>${escapeHtml(f)}</li>`).join("");
      html = `<p class="t">Guía de estudio revisada</p><p class="sub">La preparamos nosotros con una IA más avanzada y la revisamos para que sea correcta y completa: es tu base sólida del tema.</p>${items?`<ul>${items}</ul>`:""}`;
    }else if(pdfs.length){
      const items = pdfs.slice(0,4).map(f=>`<li>${escapeHtml(f)}</li>`).join("");
      html = `<p class="t">Basado en tus guías de clase</p><ul>${items}${apunte}</ul>`;
    }else if(apuntes){
      const items = acts.slice(0,4).map(a=>`<li>${escapeHtml(a.nombre)}</li>`).join("");
      html = `<p class="t">Basado en tus apuntes del cuaderno</p>${items?`<ul>${items}</ul>`:""}`;
    }else if(basado && acts.length){
      const items = acts.slice(0,4).map(a=>`<li>${escapeHtml(a.nombre)}</li>`).join("");
      const extra = acts.length>4 ? `<li>…y ${acts.length-4} más</li>` : "";
      html = `<p class="t">Basado en tu clase</p><ul>${items}${extra}</ul>`;
    }else{
      // IA pura (tema del próximo año por título, o tema sin guía): que quede claro que es al momento
      html = `<p class="t">Creado con IA en el momento</p><p class="sub">Contenido nuevo hecho por inteligencia artificial, distinto cada vez. Ideal para practicar más.</p>`;
    }
    // cuando es IA con material real, se agrega la aclaración de que la actividad se generó al momento
    if(esIA && (pdfs.length || apuntes || (basado && acts.length))) html += `<p class="sub ia">Ejercicios creados con IA en el momento.</p>`;
    // explicación breve del botón Reportar (solo donde aparece: práctica/quiz/examen, con sesión, no Cumbre)
    if(puedeReportar() && (modo==="retos"||modo==="quiz"||modo==="examen"))
      html += `<p class="sub rep">¿Un ejercicio salió mal o no se entiende? Toca <b>Reportar</b> (dos toques para confirmar) y te damos otro en su lugar.</p>`;
    if(html){ const b=document.createElement("div"); b.className="basado"+(esIA?" ia":""); b.innerHTML=html; res.appendChild(b); }
  }
  // ── "Siguiente paso" al terminar una actividad (2026-10-20) ──
  // Antes el resultado terminaba en "¡Tú puedes!" y para seguir había que tocar Atrás y elegir
  // otra actividad a mano. Las cuatro ya forman un camino (Entiende → Practica → Comprueba →
  // Examen) y pasoSugerido() ya sabía qué toca según lo hecho con ESE tema, nota del quiz incluida
  // (menos de 80% → repetir el quiz). Solo faltaba ofrecerlo: UN botón dominante que lanza el
  // paso directo, y un enlace secundario para elegir otra actividad.
  const ORDEN_MODOS=["resumen","retos","quiz","examen"];
  function siguienteModo(meta, modoActual){
    const sug=pasoSugerido(meta&&meta.materia, meta&&meta.tema);
    if(sug.modo!==modoActual || modoActual==="quiz") return sug;   // quiz flojo → repetir es lo correcto
    // la práctica/examen se registran recién al revelar una respuesta: si la sugerencia todavía es
    // el mismo modo, se ofrece el siguiente del camino
    const i=ORDEN_MODOS.indexOf(modoActual);
    return (i>=0 && i<ORDEN_MODOS.length-1) ? { modo:ORDEN_MODOS[i+1], motivo:"Sigue con el próximo paso" } : null;
  }
  function renderSiguientePaso(res, meta, modoActual){
    if(MODO_LAB) return;
    const s=siguienteModo(meta, modoActual);
    const mo=s && MODOS.find(m=>m.id===s.modo);
    // para dominar hace falta un quiz de 5+ preguntas: se preselecciona esa cantidad
    if(s && s.minCant && cantidad<s.minCant){ cantidad=s.minCant; const cc=$("#count"); if(cc) cc.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(Number(b.dataset.n)===cantidad))); }
    const c=document.createElement("div"); c.className="card sigPaso";
    const flecha=`<svg class="wizArrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
    if(mo){
      const cta=mo.cta || "Seguir";
      c.innerHTML=`<div class="sigHead">${modoIcono(mo.id, "sigIco")}`+
        `<span class="sigTx"><span class="sigEyebrow">Siguiente paso</span><b>${escapeHtml(mo.nombre)}</b>`+
        `<small>${escapeHtml(s.motivo||mo.desc)}</small></span></div>`+
        // misma elección de cantidad que en "Personaliza tu actividad" (sin esto el paso salía
        // con la cantidad vieja y la niña no podía elegir)
        (mo.conteo ? `<p class="wizAux">${escapeHtml(preguntaCantidad(mo.id))}</p><div class="count sigCount" role="group" aria-label="Cantidad">`+
          [3,5,8].map(n=>`<button type="button" data-n="${n}" aria-pressed="${n===cantidad}">${n}</button>`).join("")+`</div>` : "")+
        `<button class="go wizGo sigGo" type="button"><span>${escapeHtml(cta)}</span>${flecha}</button>`+
        `<button class="sigOtra" type="button">Elegir otra actividad</button>`;
      c.querySelectorAll(".sigCount button").forEach(btn=>{
        btn.onclick=()=>{
          cantidad=Number(btn.dataset.n);
          c.querySelectorAll(".sigCount button").forEach(b=>b.setAttribute("aria-pressed",String(b===btn)));
          $("#count").querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(Number(b.dataset.n)===cantidad)));
        };
      });
      c.querySelector(".sigGo").onclick=()=>{ setModo(mo.id); generar(); };
    }else{
      // camino completo (examen hecho y quiz aprobado): el siguiente paso es otro tema
      c.innerHTML=`<div class="sigHead"><span class="sigTx"><span class="sigEyebrow">Siguiente paso</span>`+
        `<b>¡Terminaste este tema!</b><small>Elige otro para seguir aprendiendo.</small></span></div>`+
        `<button class="go wizGo sigGo" type="button"><span>Elegir otro tema</span>${flecha}</button>`+
        `<button class="sigOtra" type="button">Elegir otra actividad</button>`;
      c.querySelector(".sigGo").onclick=()=>mostrarPaso(1);
    }
    c.querySelector(".sigOtra").onclick=()=>mostrarPaso(2);
    res.appendChild(c);
  }
  function renderFooter(res){
    const nom=(SESION.nombre||"").split(" ")[0]||"";
    const f=document.createElement("p"); f.className="footer";
    f.innerHTML=`<span>${nom ? `Sigue así, ${escapeHtml(nom)}.` : "Buen trabajo."}</span>`;
    res.appendChild(f);
  }

  // ───────── reportar contenido malo (retos / quiz / examen) ─────────
  // Si un ejercicio o pregunta está malo (mal redactado, incorrecto, lo que sea),
  // cualquiera lo reporta con la banderita: el reporte queda en Supabase (tabla
  // reportes_contenido, la revisamos aparte) y ESE ítem —solo ese— se regenera con
  // IA (cantidad 1 + "recientes" para no repetir lo de pantalla) y se reemplaza al
  // momento. Excluidos: resúmenes y Cumbre (la IA no la toca).
  function puedeReportar(){ return !MODO_LAB && SESION && SESION.id!=null; }
  function enviarReporte(item, meta, modo){
    try{ fetch(API_ACTIVIDAD,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      accion:"reportar_item", usuario_id:SESION.id, materia:(meta&&meta.materia)||null,
      tema:(meta&&meta.tema)||null, grado:(meta&&meta.grado)||gradoActivo(), modo,
      origen: ultimoCurado?"guia":"ia", item })}); }catch(_){}
  }
  async function regenerarItem(meta, modo){
    const mat=(meta&&meta.materia)||"General", tema=(meta&&meta.tema)||"", gr=(meta&&meta.grado)||gradoActivo();
    const body={ materia:mat, tema, grado:gr, cantidad:1, contexto:ultimoContexto, modo,
      token:(SESION&&!SESION.aulaOff&&SESION.token)||null, fotos:[], usuario_id:(SESION&&SESION.id)||null,
      sinCurado:true, nocache:true, recientes:recientesDe(mat,tema,modo).slice(-12), porReporte:true };
    try{
      const r=await fetch(API_GENERAR,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const d=await r.json().catch(()=>null);
      if(!d || d.error || d.limiteIA) return null;
      if(d.ia){ IA_ESTADO=d.ia; pintarEnergiaIA(); }
      const nuevo=(Array.isArray(d.ejercicios)&&d.ejercicios[0])||(Array.isArray(d.preguntas)&&d.preguntas[0])||null;
      if(nuevo) acumularRecientes(mat,tema,modo,d);   // que el próximo cambio tampoco lo repita
      return nuevo;
    }catch(_){ return null; }
  }
  // Banderita por tarjeta. getItem() da el ítem vigente; alReemplazar(nuevo) lo repinta.
  // Si soloReporte() da true (quiz ya terminado, la nota ya quedó), guarda el reporte
  // sin regenerar. Doble toque = confirmación (evita reportes por toques accidentales).
  function zonaReporte(getItem, meta, modo, alReemplazar, soloReporte){
    if(!puedeReportar()) return null;
    const b=document.createElement("button"); b.type="button"; b.className="repBtn";
    b.textContent="Reportar"; b.title="¿Está malo este ejercicio? Repórtalo y te doy otro";
    b.onclick=async ()=>{
      if(b.dataset.busy) return;
      if(!b.dataset.arm){
        b.dataset.arm="1"; b.classList.add("arm"); b.textContent="¿Cambiarlo por otro? Toca de nuevo";
        setTimeout(()=>{ if(!b.dataset.busy){ delete b.dataset.arm; b.classList.remove("arm"); b.textContent="Reportar"; } }, 4500);
        return;
      }
      b.dataset.busy="1"; b.disabled=true;
      enviarReporte(getItem(), meta, modo);   // el reporte se guarda SIEMPRE (aunque el cambio falle)
      if(soloReporte && soloReporte()){ b.textContent="¡Gracias! Quedó reportado"; return; }
      b.textContent="Cambiándolo…";
      const nuevo=await regenerarItem(meta, modo);
      if(nuevo){ alReemplazar(nuevo); }
      else{
        delete b.dataset.busy; delete b.dataset.arm; b.classList.remove("arm"); b.disabled=false;
        b.textContent="Reportado · no pude cambiarlo, prueba luego";
        setTimeout(()=>{ b.textContent="Reportar"; }, 3400);
      }
    };
    return b;
  }

  // ★ 2026-11-12 (MEJORAS 3): después de "Ver respuesta" se pregunta "¿Te salió?" (Sí / Todavía no).
  //   Antes bastaba con tocar "Ver respuesta" una vez para que el tema contara como practicado, y se
  //   podían abrir todas en segundos. Ahora la actividad cuenta cuando se autoevaluó al menos la
  //   mitad; el resultado va al registro de estudio (Familia: "le salieron 3 de 5") y al final se
  //   ofrece repetir los que no salieron.
  function crearAutoEval(n, meta, modo, fin, reabrir){
    const est=new Array(n).fill(null);   // por ítem: "si" | "no" | null
    let registrado=false;
    const actualizar=()=>{
      const ev=est.filter(Boolean).length, si=est.filter(x=>x==="si").length;
      if(ESTUDIO){ ESTUDIO.aciertos=si; ESTUDIO.total=ev; }
      if(!registrado && ev>=Math.ceil(n/2)){ registrado=true; registrarActividad(meta, modo); }
      fin.innerHTML=""; fin.className="autoFin hidden";
      if(ev<n) return;
      const no=est.map((x,i)=>x==="no"?i:-1).filter(i=>i>=0);
      fin.className="card autoFin";
      fin.innerHTML=`<p class="autoFinTit">Te salieron ${si} de ${n}</p>`+(no.length
        ? `<p class="autoFinTx">Vuelve a intentar ${no.length===1?"el que no te salió":"los que no te salieron"}, esta vez sin mirar la respuesta.</p><button class="go autoRepetir" type="button">${no.length===1?"Repetir el que no me salió":`Repetir los ${no.length} que no me salieron`}</button>`
        : `<p class="autoFinTx">¡Muy bien! Ya puedes pasar al siguiente paso.</p>`);
      ofrecerAvisos(fin);
      const b=fin.querySelector(".autoRepetir");
      if(b) b.onclick=()=>{ no.forEach(i=>{ est[i]=null; reabrir(i); }); actualizar(); reabrir(no[0], true); };
    };
    return {
      marcar(i, v){ est[i]=v; actualizar(); },
      limpiar(i){ est[i]=null; actualizar(); },
    };
  }
  // ★ 2026-11-12 (MEJORAS 3, etapa 2): si la IA trae "resultado" (el valor final, corto), la niña lo
  //   escribe y la app lo compara sola: números con coma o punto, fracciones, signo, sin espacios ni
  //   unidades. Si acierta, se muestra la respuesta y queda "Sí, me salió"; si no, puede reintentar o
  //   ver la respuesta. Ejercicios sin "resultado" (o de bancos viejos) siguen como antes.
  function numeroDe(txt){
    let t=String(txt==null?"":txt).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")
      .replace(/[−–—]/g,"-").replace(/\s+/g,"").replace(/^[a-z]\w*=/,"");   // "x = 7" → "7"
    t=t.replace(/[a-z°%$€]+\.?$/,"");                                        // unidades al final
    if(/^-?\d+\/\d+$/.test(t)){ const [a,b]=t.split("/").map(Number); return b ? a/b : null; }
    if(/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t=t.replace(/\./g,"").replace(",",".");   // 1.250,5
    else if(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) && !/^-?\d+,\d{1,2}$/.test(t)) t=t.replace(/,/g,"");   // 1,250.5
    else t=t.replace(",",".");
    return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
  }
  function textoPlano(txt){ return String(txt==null?"":txt).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[−–—]/g,"-").replace(/[^a-z0-9\-\/.,=]/g,"").replace(/\.$/,""); }
  function mismoResultado(dado, esperado){
    const a=numeroDe(dado), b=numeroDe(esperado);
    if(a!=null && b!=null) return Math.abs(a-b) <= 1e-6*Math.max(1,Math.abs(b));
    // 2026-11-16 (reporte 12 de Martina): comparar números ("<", ">", "="). textoPlano borra los
    // símbolos, así que "<" quedaba vacío y NINGUNA respuesta valía. Ahora "<", "menor" y
    // "menor que" valen lo mismo (igual con mayor e igual).
    const signo=(t)=>{ const x=String(t==null?"":t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim();
      const menor=/<|≤|\bmenor\b/.test(x), mayor=/>|≥|\bmayor\b/.test(x), igual=/=|\bigual(es)?\b/.test(x);
      return menor+mayor+igual===1 ? (menor?"<":mayor?">":"=") : null; };
    if(/^\s*(<|>|=|≤|≥|(es\s+)?(menor|mayor)(\s+que)?|(es\s+)?igual(es)?(\s+a)?)\s*\.?\s*$/i.test(String(esperado||""))){
      const e=signo(esperado), d=signo(dado);
      return !!e && e===d;
    }
    if(!textoPlano(dado)) return false;
    if(textoPlano(dado)===textoPlano(esperado)) return true;
    // varios números ("8, 9 y 10"): vale en cualquier orden y separados por coma, espacio o "y"
    const lista=(t,re)=>String(t||"").trim().split(re).filter(Boolean).map(numeroDe);
    const E=lista(esperado, /\s*(?:;|,\s+|\sy\s)\s*/);
    if(E.length>=2 && E.every(v=>v!=null)){
      const orden=(l)=>l.slice().sort((x,y)=>x-y).join("|");
      for(const re of [/\s*(?:;|,\s+|\sy\s|\s+)\s*/, /\s*(?:[;,]|\sy\s|\s+)\s*/]){
        const D=lista(dado, re);
        if(D.length===E.length && D.every(v=>v!=null) && orden(D)===orden(E)) return true;
      }
      return false;
    }
    // respuestas en palabras: vale si escribió todas las palabras de la esperada ("hacia abajo" ⊇ "abajo")
    const pal=(t)=>String(t||"").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").split(/[^a-z0-9ñ]+/).filter(w=>w && !["a","al","el","la","los","las","un","una","de","del","hacia","es","son","cada","uno"].includes(w));
    const esp=pal(esperado), dad=new Set(pal(dado));
    return esp.length>0 && esp.length<=4 && !esp.some(w=>/^\d/.test(w)) && esp.every(w=>dad.has(w));
  }
  // la pregunta "¿Te salió?" bajo la respuesta revelada (inicial: "si" si ya lo comprobó la app)
  function zonaAutoEval(c, i, ae, pregunta, inicial){
    const z=document.createElement("div"); z.className="autoEval";
    z.innerHTML=`<span>${escapeHtml(pregunta)}</span><div class="autoEvalBtns"><button type="button" class="aeSi" aria-pressed="false">Sí</button><button type="button" class="aeNo" aria-pressed="false">Todavía no</button></div>`;
    const si=z.querySelector(".aeSi"), no=z.querySelector(".aeNo");
    const elegir=(v)=>{ si.setAttribute("aria-pressed",String(v==="si")); no.setAttribute("aria-pressed",String(v==="no")); c.dataset.ae=v; ae.marcar(i, v); };
    si.onclick=()=>elegir("si"); no.onclick=()=>elegir("no");
    if(inicial) elegir(inicial);
    return z;
  }
  function tieneResultado(e){ return !!(e && typeof e.resultado==="string" && e.resultado.trim() && e.resultado.trim().length<=40); }
  function renderRetos(res, ejercicios, meta){
    if(!ejercicios.length){ res.appendChild(vacio("No llegaron retos. Intenta otra vez.")); return; }
    const fin=document.createElement("div"); fin.className="autoFin hidden";
    const llenadores=[], tarjetas=[];
    const ae=crearAutoEval(ejercicios.length, meta, "retos", fin, (i, ir)=>{ if(ir){ try{ tarjetas[i].scrollIntoView({behavior:"smooth",block:"start"}); }catch(_){} } else llenadores[i](ejercicios[i]); });
    ejercicios.forEach((e,i)=>{
      const c=tarjeta(i);
      const llenar=(e)=>{
        delete c.dataset.ae;
        c.innerHTML=`<div class="cardTop"><span class="tag">Reto ${i+1}</span></div>
          <p class="q">${escapeHtml(e.enunciado||"")}</p>
          ${figuraHTML(e.figura)}
          ${tieneResultado(e)?`<div class="respBox"><input class="respIn" type="text" inputmode="text" autocomplete="off" enterkeyhint="done" placeholder="Tu resultado" aria-label="Tu resultado"><button type="button" class="mini comp">Comprobar</button></div><p class="respMsg" aria-live="polite"></p>`:``}
          <div class="reveals">
            ${e.pista?`<button class="mini hint">Pista</button>`:``}
            <button class="mini ans">Ver respuesta</button>
          </div>
          ${e.pista?`<div class="reveal hint"><b>Pista:</b> ${escapeHtml(e.pista)}</div>`:``}
          <div class="reveal ans"><b>Respuesta:</b> ${escapeHtml(e.solucion||"")}</div>`;
        const h=c.querySelector(".mini.hint"), a=c.querySelector(".mini.ans");
        if(h) h.onclick=()=>{ c.querySelector(".reveal.hint").classList.add("show"); h.disabled=true; estudioCuenta("pistas"); };
        const revelar=(inicial)=>{ const r=c.querySelector(".reveal.ans"); if(r.classList.contains("show")) return; r.classList.add("show"); a.disabled=true; estudioCuenta("revelados");
          r.appendChild(zonaAutoEval(c, i, ae, "¿Te salió?", inicial)); };
        a.onclick=()=>revelar();
        const inp=c.querySelector(".respIn"), comp=c.querySelector(".mini.comp"), msg=c.querySelector(".respMsg");
        if(inp){
          let intentos=0;
          const comprobar=()=>{
            const v=inp.value.trim(); if(!v) { inp.focus(); return; }
            intentos++;
            if(mismoResultado(v, e.resultado)){
              msg.className="respMsg ok"; msg.textContent="¡Correcto!"; inp.disabled=true; comp.disabled=true; revelar("si");
            }else{
              msg.className="respMsg mal";
              msg.textContent= intentos>=2 ? "Todavía no. Puedes abrir la pista o ver la respuesta." : "Todavía no. Revisa tu procedimiento y prueba otra vez.";
            }
          };
          comp.onclick=comprobar;
          inp.addEventListener("keydown",(ev)=>{ if(ev.key==="Enter") comprobar(); });
        }
        const z=zonaReporte(()=>ejercicios[i], meta, "retos", (nuevo)=>{ ejercicios[i]=nuevo; ae.limpiar(i); llenar(nuevo); });
        if(z) c.querySelector(".cardTop").appendChild(z);
      };
      llenadores[i]=llenar; tarjetas[i]=c;
      llenar(e);
      res.appendChild(c);
    });
    res.appendChild(fin);
  }

  function renderExamen(res, preguntas, meta){
    if(!preguntas.length){ res.appendChild(vacio("No llegaron preguntas. Intenta otra vez.")); return; }
    const fin=document.createElement("div"); fin.className="autoFin hidden";
    const llenadores=[], tarjetas=[];
    const ae=crearAutoEval(preguntas.length, meta, "examen", fin, (i, ir)=>{ if(ir){ try{ tarjetas[i].scrollIntoView({behavior:"smooth",block:"start"}); }catch(_){} } else llenadores[i](preguntas[i]); });
    preguntas.forEach((p,i)=>{
      const c=tarjeta(i);
      const llenar=(p)=>{
        delete c.dataset.ae;
        c.innerHTML=`<div class="cardTop"><span class="tag">Pregunta ${i+1}</span></div>
          <p class="q">${escapeHtml(p.pregunta||"")}</p>
          <div class="reveals"><button class="mini ans">Ver respuesta</button></div>
          <div class="reveal ans"><b>Respuesta:</b> ${escapeHtml(p.respuesta||"")}${p.explicacion?`<div class="comoRes"><b>Cómo se resuelve:</b> ${escapeHtml(p.explicacion)}</div>`:``}</div>`;
        const a=c.querySelector(".mini.ans");
        a.onclick=()=>{ const r=c.querySelector(".reveal.ans"); r.classList.add("show"); a.disabled=true; estudioCuenta("revelados");
          r.appendChild(zonaAutoEval(c, i, ae, "¿La respondiste bien?")); };
        const z=zonaReporte(()=>preguntas[i], meta, "examen", (nuevo)=>{ preguntas[i]=nuevo; ae.limpiar(i); llenar(nuevo); });
        if(z) c.querySelector(".cardTop").appendChild(z);
      };
      llenadores[i]=llenar; tarjetas[i]=c;
      llenar(p);
      res.appendChild(c);
    });
    res.appendChild(fin);
  }

  function renderResumen(res, d){
    const c=document.createElement("div"); c.className="sumCard";
    let html=`<div class="sumHead"><span class="tag">Resumen</span></div>`;
    if(d.titulo) html+=`<h2>${escapeHtml(d.titulo)}</h2>`;
    if(d.intro)  html+=`<p class="sumIntro">${escapeHtml(d.intro)}</p>`;
    const secciones = Array.isArray(d.secciones) ? d.secciones : [];
    if(secciones.length){
      html+=secciones.map(s=>{
        const pasos = Array.isArray(s.pasos) ? s.pasos : [];
        return `<div class="sumSec">
          ${s.titulo?`<h3>${escapeHtml(s.titulo)}</h3>`:``}
          ${s.explicacion?`<p>${escapeHtml(s.explicacion)}</p>`:``}
          ${figuraHTML(s.figura)}
          ${pasos.length?`<ol class="sumPasos">${pasos.map(p=>`<li>${escapeHtml(p)}</li>`).join("")}</ol>`:``}
          ${s.ejemplo?`<div class="sumEj"><b>Ejemplo:</b> ${escapeHtml(s.ejemplo)}</div>`:``}
        </div>`;
      }).join("");
    }
    // compat: resúmenes viejos (cacheados) traen "puntos" en vez de "secciones"
    const puntos = Array.isArray(d.puntos) ? d.puntos : [];
    if(!secciones.length && puntos.length){
      html+=`<ul class="sumPts">${puntos.map(p=>`<li>${escapeHtml(p)}</li>`).join("")}</ul>`;
    }
    if(d.idea_clave) html+=`<div class="sumKey"><b>Lo más importante:</b> ${escapeHtml(d.idea_clave)}</div>`;
    c.innerHTML=html;
    res.appendChild(c);
  }

  // ★ 2026-11-12 (MEJORAS 6, 7, 9): el quiz va de a UNA pregunta por pantalla, con barra de avance
  //   y botón "Siguiente"; la barra de navegación se oculta mientras dura (antes eran todas en una
  //   lista larga con la barra encima). Salir a medias pide confirmación. Al terminar, "Repasar las
  //   que fallé" vuelve a preguntarlas ahí mismo.
  let QUIZ_ACTIVO=null;   // estado del quiz en pantalla (para avisar antes de salir)
  function quizModo(estado){ QUIZ_ACTIVO=estado||null; document.body.classList.toggle("quiz-activo", !!estado); }
  function renderQuiz(res, preguntas, meta){
    if(!preguntas.length){ res.appendChild(vacio("No llegó el quiz. Intenta otra vez.")); return; }
    const total=preguntas.length;
    const estado = { resp:0, ok:0, total, fallidas:[], done:false, meta, terminar:null };
    const head=document.createElement("div"); head.className="quizHead";
    head.innerHTML=`<div class="quizProg"><span class="quizPaso"></span><span class="quizOk"></span></div><div class="quizBar"><i></i></div>`;
    res.appendChild(head);
    const cards=[]; let actual=0;
    const avance=()=>{
      head.querySelector(".quizPaso").textContent = estado.done ? "Quiz terminado" : `Pregunta ${actual+1} de ${total}`;
      head.querySelector(".quizOk").textContent = `${estado.ok} ${estado.ok===1?"acierto":"aciertos"}`;
      head.querySelector(".quizBar i").style.width = Math.round(estado.resp/total*100)+"%";
    };
    const mostrar=(i)=>{
      actual=i; cards.forEach((c,k)=>c.classList.toggle("hidden", k!==i)); avance();
      try{ head.scrollIntoView({behavior:"smooth",block:"start"}); }catch(_){}
    };
    estado.terminar=(mostrarNota)=>{
      if(estado.done) return; estado.done=true; quizModo(null);
      cards.forEach(c=>c.classList.remove("hidden"));   // terminado: puede revisar todas
      avance();
      if(mostrarNota) mostrarResultadoQuiz(res, estado, meta); else cerrarQuiz(estado, meta);
    };
    preguntas.forEach((p,i)=>{
      const c=tarjeta(0); c.classList.add("quizCard");
      const llenar=(p)=>{
        const opciones = Array.isArray(p.opciones) ? p.opciones : [];
        const correcta = Number(p.correcta);
        delete c.dataset.done;
        const letras="ABCDE";
        const ultima = i===total-1;
        c.innerHTML=`<div class="cardTop"><span class="tag">Pregunta ${i+1}</span></div>
          <p class="q">${escapeHtml(p.pregunta||"")}</p>
          ${figuraHTML(p.figura)}
          <div class="opts">${opciones.map((o,j)=>`<button class="opt"><span class="letra">${letras[j]||"•"}</span><span>${escapeHtml(o)}</span></button>`).join("")}</div>
          ${p.explicacion?`<div class="qexp"><b>¿Por qué?</b> ${escapeHtml(p.explicacion)}</div>`:``}
          <button class="go quizSig hidden" type="button">${ultima?"Ver mi nota":"Siguiente"}</button>`;
        const btns=[...c.querySelectorAll(".opt")];
        const sig=c.querySelector(".quizSig");
        sig.onclick=()=>{ if(estado.done) return; if(ultima || estado.resp===total) estado.terminar(true); else mostrar(i+1); };
        btns.forEach((b,j)=>{
          b.onclick=()=>{
            if(c.dataset.done || estado.done) return;
            c.dataset.done="1";
            btns.forEach((x,k)=>{ x.disabled=true; if(k===correcta) x.classList.add("ok"); });
            if(j!==correcta){
              b.classList.add("bad");
              estado.fallidas.push({ i, pregunta:p.pregunta, opciones, correcta, elegida:j, explicacion:p.explicacion, figura:p.figura });
            }
            const exp=c.querySelector(".qexp"); if(exp) exp.classList.add("show");
            estado.resp++; if(j===correcta) estado.ok++;
            estudioCuenta("respondidas");
            sig.classList.remove("hidden");
            if(estado.resp===total) sig.textContent="Ver mi nota";
            avance();
          };
        });
        // banderita: si el quiz YA terminó solo guarda el reporte (la nota ya quedó);
        // si no, cambia la pregunta y, si ya estaba respondida, descuenta su aporte.
        const z=zonaReporte(()=>preguntas[i], meta, "quiz", (nuevo)=>{
          if(c.dataset.done){
            estado.resp--; estudioCuenta("respondidas", -1);
            const fIdx=estado.fallidas.findIndex(f=>f.i===i);
            if(fIdx>=0) estado.fallidas.splice(fIdx,1); else estado.ok--;
          }
          preguntas[i]=nuevo; llenar(nuevo); avance();
        }, ()=>estado.done);
        if(z) c.querySelector(".cardTop").appendChild(z);
      };
      llenar(p);
      cards.push(c); res.appendChild(c);
    });
    quizModo(estado);
    mostrar(0);
  }

  // Salir con un quiz a medias: confirma. Todo respondido sin ver la nota → se guarda solo.
  async function puedeSalirDelQuiz(){
    const q=QUIZ_ACTIVO; if(!q || q.done) return true;
    if(q.resp>=q.total){ q.terminar(false); return true; }
    if(q.resp===0){ quizModo(null); return true; }
    const salir=await preguntar("¿Salir del quiz?", `Respondiste ${q.resp} de ${q.total}. Si sales ahora, no se guarda la nota.`, "Salir", "Seguir con el quiz");
    if(!salir) return false;
    if(q.fallidas.length) guardarErrores(q.fallidas, q.meta).then(cargarErrores);   // lo que falló sí sirve para repasar
    quizModo(null);
    return true;
  }
  // Diálogo propio (el confirm() del navegador se ve mal en la app instalada). Promesa → true/false.
  function preguntar(titulo, texto, si, no){
    return new Promise(listo=>{
      const fondo=document.createElement("div"); fondo.className="dlgFondo";
      fondo.innerHTML=`<div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlgTit"><p class="dlgTit" id="dlgTit">${escapeHtml(titulo)}</p><p class="dlgTx">${escapeHtml(texto)}</p><div class="dlgBtns"><button type="button" class="dlgNo">${escapeHtml(no)}</button><button type="button" class="dlgSi">${escapeHtml(si)}</button></div></div>`;
      const cerrar=(v)=>{ fondo.remove(); listo(v); };
      fondo.querySelector(".dlgSi").onclick=()=>cerrar(true);
      fondo.querySelector(".dlgNo").onclick=()=>cerrar(false);
      fondo.onclick=(e)=>{ if(e.target===fondo) cerrar(false); };
      document.body.appendChild(fondo);
      fondo.querySelector(".dlgNo").focus();
    });
  }

  // guarda la nota y lo fallado (sin pintar nada): lo usan la nota en pantalla y el "salir" con todo respondido
  function cerrarQuiz(estado, meta){
    if(estado.cerrado) return; estado.cerrado=true;
    // guarda lo que falló para "repasar mis errores" y refresca el contador
    if(estado.fallidas && estado.fallidas.length){ guardarErrores(estado.fallidas, meta).then(cargarErrores); }
    // registra el quiz con su nota (alimenta la ruta de aprendizaje y las marcas ⭐)
    registrarActividad(meta, "quiz", { aciertos:estado.ok, total:estado.total });
    if(ESTUDIO){ ESTUDIO.aciertos=estado.ok; ESTUDIO.total=estado.total; }
  }
  // nota (sobre 20) + mensaje de motivación al terminar el quiz
  function mostrarResultadoQuiz(res, estado, meta){
    cerrarQuiz(estado, meta);
    const pct = estado.total ? estado.ok/estado.total : 0;
    const nota = Math.max(1, Math.round(pct*20));
    let msg;
    if(pct>=0.9)      msg="¡Excelente! Dominaste el tema.";
    else if(pct>=0.7) msg="¡Muy bien! Vas por buen camino.";
    else if(pct>=0.5) msg="¡Bien! Sigue practicando un poquito más.";
    else              msg="¡No te rindas! Repasa y vuelve a intentarlo.";
    const emo = pct>=0.7 ? "celebrando" : "animando";
    const c=document.createElement("div"); c.className="card quizFin";
    c.style.animationDelay="0.05s";
    const nf=(estado.fallidas||[]).length;
    c.innerHTML=`<div class="quizFinTop"><span class="quizFinIco${pct>=0.7?" ok":""}" aria-hidden="true">${homeIcono(pct>=0.7?"trofeo":"chispa")}</span><span class="tag">Resultado</span></div>
      <p class="q quizFinNota">${nota}<small>/20</small> <span>· ${estado.ok} de ${estado.total} correctas</span></p>
      <div class="sumKey"><b>${escapeHtml(msg)}</b></div>
      ${nf?`<button class="go quizRepasar" type="button">${nf===1?"Repasar la que fallé":`Repasar las ${nf} que fallé`}</button>`:""}`;
    // al terminar, la nota va ARRIBA (las preguntas quedan debajo para revisarlas)
    const head=res.querySelector(".quizHead");
    if(head && head.nextSibling) res.insertBefore(c, head.nextSibling); else res.appendChild(c);
    const rb=c.querySelector(".quizRepasar");
    if(rb) rb.onclick=()=>{
      rb.remove();
      const cont=document.createElement("div"); cont.className="repasoQuiz";
      cont.innerHTML=`<p class="repasoTit">Vuelve a intentarlas</p>`;
      let quedan=nf;
      estado.fallidas.forEach(f=>{
        cont.appendChild(tarjetaRepaso({ ...f, materia:null, tema:null }, (card)=>{
          resolverErrorPorPregunta(f.pregunta);
          card.classList.add("errHecho"); quedan--;
          if(!quedan){ const fin=document.createElement("p"); fin.className="repasoFin"; fin.textContent="¡Las repasaste todas!"; cont.appendChild(fin); }
        }));
      });
      c.appendChild(cont);
      try{ cont.scrollIntoView({behavior:"smooth",block:"start"}); }catch(_){}
    };
    if(!MODO_LAB) renderOtros(res);   // en el cuarto no hay "generar otros"
    renderSiguientePaso(res, meta, "quiz");
    ofrecerAvisos(c);
    try{ c.scrollIntoView({behavior:"smooth",block:"start"}); }catch(_){}
  }

  // ───────── vistas auxiliares ─────────
  function tarjeta(i){ const c=document.createElement("div"); c.className="card"; c.style.animationDelay=(i*0.08)+"s"; return c; }
  function vacio(t){ const d=document.createElement("div"); d.className="empty"; d.textContent=t; return d; }
  function vistaCargando(tema, mo, conFotos){
    const extra = conFotos ? " y leyendo tus apuntes" : "";
    return `<div class="loading"><span class="loadSpin" aria-hidden="true"></span>
      <div>${escapeHtml(mo.carga)} de <b>${escapeHtml(capFrase(tema))}</b>${extra}…</div>
      <div class="dots"><span></span><span></span><span></span></div></div>
      ${[0,1,2].map(()=>`<div class="skel"><div class="bar s"></div><div class="bar m"></div><div class="bar l"></div></div>`).join("")}`;
  }

  // ───────── fotos del cuaderno (apuntes) ─────────
  // Comprime la imagen en el teléfono (más liviana = más rápido y barato) y la deja en base64.
  function comprimirImagen(file, maxLado=1600, calidad=0.82){
    return new Promise((resolve,reject)=>{
      const img=new Image(); const url=URL.createObjectURL(file);
      img.onload=()=>{
        URL.revokeObjectURL(url);
        let w=img.naturalWidth||img.width, h=img.naturalHeight||img.height;
        const m=Math.max(w,h); if(m>maxLado){ const r=maxLado/m; w=Math.round(w*r); h=Math.round(h*r); }
        const c=document.createElement("canvas"); c.width=w; c.height=h;
        c.getContext("2d").drawImage(img,0,0,w,h);
        const dataUrl=c.toDataURL("image/jpeg", calidad);
        resolve({ mime:"image/jpeg", data:dataUrl.split(",")[1] });
      };
      img.onerror=()=>{ URL.revokeObjectURL(url); reject(new Error("no se pudo leer la imagen")); };
      img.src=url;
    });
  }
  function pintarFotos(){
    const cont=$("#fotos"); if(!cont) return; cont.innerHTML="";
    fotos.forEach((f,i)=>{
      const d=document.createElement("div"); d.className="thumb";
      d.innerHTML=`<img src="data:${f.mime};base64,${f.data}" alt="apunte ${i+1}"><button title="Quitar" aria-label="Quitar foto">×</button>`;
      d.querySelector("button").onclick=()=>{ fotos.splice(i,1); pintarFotos(); };
      cont.appendChild(d);
    });
    const add=$("#addFoto"); if(add) add.classList.toggle("hidden", fotos.length>=MAX_FOTOS);
    pintarAcciones();   // con fotos → solo "Con IA" (los apuntes son personales)
  }
  $("#fotoInput").addEventListener("change", async (e)=>{
    const files=[...(e.target.files||[])];
    for(const f of files){
      if(fotos.length>=MAX_FOTOS) break;
      if(!/^image\//.test(f.type||"")) continue;
      try{ fotos.push(await comprimirImagen(f)); }catch(_){}
    }
    e.target.value="";
    pintarFotos();
  });
  // Alertas 2.0: placa tintada + ícono SVG, sin emojis (las usan TODAS las pantallas).
  // Los SVG van INLINE a propósito: como const arriba quedarían en zona muerta (TDZ) si
  // alguien llamara a estas funciones durante la evaluación del script.
  function errBox(titulo, detalle){
    return `<div class="err" role="alert"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.6v5"/><path d="M12 16.3h.01"/></svg></span>`
      + `<div>${escapeHtml(titulo)}${detalle?`<small>${escapeHtml(detalle)}</small>`:""}</div></div>`;
  }
  function avisoBox(titulo){
    return `<div class="aviso" role="status"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.7h.01"/></svg></span>`
      + `<div>${escapeHtml(titulo)}</div></div>`;
  }
  // tras un 429 (límite por minuto), bloquea el botón con cuenta regresiva para no empeorar el límite
  function enfriar(btn, segs){
    const txt = (MODOS.find(m=>m.id===modoSel)||MODOS[0]).verbo;
    let s = segs; btn.disabled=true; btn.textContent=`Espera ${s}s…`;
    const id=setInterval(()=>{
      s--;
      if(s<=0){ clearInterval(id); btn.textContent=txt; btn.disabled = !temaActual(); }
      else btn.textContent=`Espera ${s}s…`;
    },1000);
  }
  // botón para regenerar SIN caché — variedad bajo demanda (retos/examen/quiz)
  function botonOtros(txt, fn, alt){
    const b=document.createElement("button"); b.className="otros"+(alt?" ia":"");
    b.textContent=txt; b.onclick=fn; return b;
  }
  // textos claros (antes "Otros con IA" / "¿Cuántas preguntas?" también en la práctica, que son ejercicios)
  function textoOtros(){ return modoSel==="retos" ? "Dame otros ejercicios" : "Dame otras preguntas"; }
  function preguntaCantidad(id){ return id==="retos" ? "¿Cuántos ejercicios quieres?" : "¿Cuántas preguntas quieres?"; }
  function renderOtros(res){
    const wrap=document.createElement("div"); wrap.className="otrosWrap";
    if(ultimoCurado){
      // lo mostrado vino de nuestra guía: "otra de la guía" (sin repetir) o pasar a IA
      wrap.appendChild(botonOtros("Más de la guía", ()=>generar({via:"guia"})));
      wrap.appendChild(botonOtros("Nuevas con IA", ()=>generar({via:"ia", nocache:true}), true));
    }else{
      wrap.appendChild(botonOtros(textoOtros(), ()=>generar({via:"ia", nocache:true})));
    }
    res.appendChild(wrap);
  }
  // figura SVG segura: se rendea como imagen (data URI) → los scripts del SVG NO se ejecutan así
  function figuraHTML(svg){
    if(!svg || typeof svg!=="string") return "";
    const s=svg.trim();
    if(!/^<svg[\s>]/i.test(s) || s.length>20000) return "";
    const limpio=s.replace(/<script[\s\S]*?<\/script>/gi,"").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi,"");
    return `<div class="figura"><img src="data:image/svg+xml;utf8,${encodeURIComponent(limpio)}" alt="figura del ejercicio" loading="lazy"></div>`;
  }

  // ───────── helpers de datos ─────────
  function temasPracticables(m){
    return (m.temas||[]).filter(t=>{
      if(!t.seccion || /^general$/i.test(t.seccion.trim())) return false;
      if(/\blapso\b/i.test(t.seccion)) return false;
      return (t.modulos||[]).some(mod=>["page","resource","url"].includes(mod.tipo));
    });
  }
  function construirLapsoMap(m){
    const map={};
    (m.temas||[]).forEach(sec=>{
      if(!/\blapso\b/i.test(sec.seccion||"")) return;
      (sec.modulos||[]).forEach(mod=>{ if(mod.tipo==="subsection" && mod.nombre) map[norm(mod.nombre)]=sec.seccion.trim(); });
    });
    return map;
  }
  function ordenLapso(s){ s=(s||"").toLowerCase();
    if(s.includes("primer")) return 1; if(s.includes("segundo")) return 2; if(s.includes("tercer")) return 3; return 9; }

  function esNumerica(nombre){ return /matemát|matemat|lógic|logic|olimpiad/i.test(nombre||""); }

  // grado de la sesión: G = grado (primaria), A = año (bachillerato)
  const ORDN={1:"1er",2:"2do",3:"3er",4:"4to",5:"5to",6:"6to"};
  function infoGrado(){
    for(const m of (SESION&&SESION.materias)||[]){
      const mm=`${m.nombreCorto||""} ${m.nombre||""}`.match(/\b([1-6])\s*([GA])\b/i);
      if(mm) return { n:+mm[1], tipo:mm[2].toUpperCase() };
    }
    // cuenta nativa: el grado viene como string en SESION.grado ("5to grado" / "1er año")
    const g = (SESION && SESION.grado) || "";
    const ma = g.match(/([1-6])\D*(grado|a[nñ]o)/i);
    if(ma) return { n:+ma[1], tipo: /a[nñ]o/i.test(ma[2]) ? "A" : "G" };
    return null;
  }
  function gradoDeSesion(){
    const g=infoGrado(); if(!g) return "";
    return g.tipo==="A" ? `${ORDN[g.n]} año` : `${ORDN[g.n]} grado`;
  }
  function gradoActivo(){ return gradoDeSesion()||"4to grado"; }

  // ───────── helpers de texto / estilo ─────────
  function norm(s){ return String(s||"").replace(/\s+/g," ").trim().toLowerCase(); }
  function stripHtml(s){ return String(s==null?"":s).replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/&[a-z]+;/g," ").replace(/\s+/g," ").trim(); }
  // nombre de materia para mostrar: sin el sufijo de grado y en MAYÚSCULAS (uniforme
  // con las del aula, que ya vienen así). Solo display — el matching usa norm().
  function limpiaNombreMateria(s){ return (String(s||"").replace(/\s*\b[1-6]\s*[GA]\b\s*$/i,"").trim() || String(s||"")).toUpperCase(); }

  function colorMateria(nombre){
    return homeMateriaVisual(nombre).color;
  }
  // Color por perfil (según el nombre) para que las cuentas se distingan.
  function colorCuenta(nombre){
    const pal=["#12B5A4","#7C4DFF","#FF6B3D","#3A8DFF","#E84CA0","#1FA86A","#F4A300"];
    const s=(nombre||"").toLowerCase(); let h=0;
    for(let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))>>>0;
    return pal[h%pal.length];
  }
  function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

  // ───────── CUARTO DE PRUEBAS (admin, oculto en #lab) ─────────
  // Panel de administración privado (oculto en la ruta #lab): aprobar el acceso de cada
  // alumno y ver/ajustar su consumo de IA. La clave se valida server-side (api/lab) y vive
  // solo en memoria (se re-pide al recargar; no se guarda en el aparato).
  const API_LAB = "https://aula-cam.vercel.app/api/lab";   // endpoint único (accion: check/usuarios/usuario_set)
  let LAB_CLAVE = "";
  let LAB_USUARIOS = [];

  function entrarLab(){
    MODO_LAB = true;
    ["#vLanding","#vLogin","#vHome","#vPendiente"].forEach(id=>{ const e=$(id); if(e) e.classList.add("hidden"); });
    $("#vLab").classList.remove("hidden");
    $("#labApp").classList.add("hidden"); $("#labLogin").classList.remove("hidden");
    $("#labErr").classList.add("hidden");
    setTimeout(()=>{ try{ $("#labClave").focus(); }catch(_){} }, 60);
  }
  async function labLogin(){
    const clave=($("#labClave").value||"").trim(); if(!clave) return;
    const btn=$("#labEntrar"); btn.disabled=true; $("#labErr").classList.add("hidden");
    try{
      const r=await fetch(API_LAB,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"check",clave})});
      if(!r.ok){ $("#labErr").classList.remove("hidden"); return; }
      LAB_CLAVE=clave;
      $("#labLogin").classList.add("hidden"); $("#labApp").classList.remove("hidden");
      labCargarUsuarios();
    }catch(_){ $("#labErr").classList.remove("hidden"); }
    finally{ btn.disabled=false; }
  }
  // ───────── panel de USUARIOS (aprobar acceso + consumo de IA) ─────────
  async function labCargarUsuarios(){
    const body=$("#labBody"); body.innerHTML=`<p class="labLoad">Cargando…</p>`;
    try{
      const r=await fetch(API_LAB,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"usuarios",clave:LAB_CLAVE})});
      if(r.status===401){ LAB_CLAVE=""; entrarLab(); return; }
      const d=await r.json(); LAB_USUARIOS=Array.isArray(d.usuarios)?d.usuarios:[]; labPintarUsuarios();
    }catch(_){ body.innerHTML=errBox("No se pudieron cargar los usuarios. Reintenta."); }
  }
  function labFecha(iso){
    if(!iso) return "—";
    try{ const d=new Date(iso); return d.toLocaleDateString("es-VE",{day:"2-digit",month:"short"})+" "+d.toLocaleTimeString("es-VE",{hour:"2-digit",minute:"2-digit"}); }
    catch(_){ return "—"; }
  }
  function labPintarUsuarios(){
    const body=$("#labBody"); body.innerHTML="";
    // los "en revisión" primero (para aprobarlos rápido), luego por acceso más reciente
    const us=LAB_USUARIOS.slice().sort((a,b)=> (a.autorizado?1:0)-(b.autorizado?1:0));
    const pend=us.filter(u=>!u.autorizado).length;
    const head=document.createElement("p"); head.className="labNota";
    head.textContent=`${us.length} usuario(s) · ${pend} en revisión`;
    body.appendChild(head);
    if(!us.length){ const e=document.createElement("div"); e.className="empty"; e.textContent="Aún no hay usuarios. Aparecen al iniciar sesión."; body.appendChild(e); return; }
    us.forEach(u=>body.appendChild(labCardUsuario(u)));
  }
  function labCardUsuario(u){
    const card=document.createElement("div"); card.className="labUser"+(u.autorizado?"":" pend");
    const ini=((u.nombre||"?").trim().charAt(0)||"?").toUpperCase();
    const top=document.createElement("div"); top.className="labUserTop";
    top.innerHTML=`<span class="labUserAv">${escapeHtml(ini)}</span>`
      +`<span class="labUserInfo"><span class="labUserNom">${escapeHtml(u.nombre||"(sin nombre)")}</span>`
      +`<span class="labUserMeta">${u.accesos} acceso(s) · ${labFecha(u.ultimo_acceso)} · id ${u.id}</span></span>`
      +`<span class="labUserGrado${u.grado?"":" sin"}">${escapeHtml(u.grado||"grado ?")}</span>`;
    card.appendChild(top);

    // acceso
    const rowA=document.createElement("div"); rowA.className="labUserRow";
    const lblA=document.createElement("span"); lblA.className="labUserK"; lblA.textContent="Acceso";
    const btnA=document.createElement("button"); btnA.className="labToggle"+(u.autorizado?" si":" no");
    btnA.textContent=u.autorizado?"Habilitado":"En revisión";
    btnA.onclick=()=>labSetUsuario(u,{autorizado:!u.autorizado},card);
    rowA.appendChild(lblA); rowA.appendChild(btnA); card.appendChild(rowA);

    // consumo de IA de hoy
    const rowB=document.createElement("div"); rowB.className="labUserRow";
    const lblB=document.createElement("span"); lblB.className="labUserK"; lblB.textContent="IA hoy";
    const gasto=document.createElement("span"); gasto.className="labUserGasto";
    gasto.innerHTML=u.ia_ilimitado
      ? `<span class="labIlim">ilimitada</span>`
      : `$${(u.gasto_hoy||0).toFixed(3)} <span class="labUserMuted">/ $${(u.ia_limite_dia_usd||0).toFixed(2)} día</span>`;
    rowB.appendChild(lblB); rowB.appendChild(gasto); card.appendChild(rowB);

    // editar tope diario + poner/quitar ilimitado
    const rowC=document.createElement("div"); rowC.className="labUserRow labUserEdit";
    const lblC=document.createElement("span"); lblC.className="labUserK"; lblC.textContent="Límite";
    const inp=document.createElement("input"); inp.type="number"; inp.step="0.01"; inp.min="0"; inp.max="5";
    inp.className="labLimInp"; inp.value=(u.ia_limite_dia_usd||0).toFixed(2); inp.disabled=!!u.ia_ilimitado;
    const save=document.createElement("button"); save.className="labLimSave"; save.textContent="Guardar"; save.disabled=!!u.ia_ilimitado;
    save.onclick=()=>{ const v=parseFloat(inp.value); if(!isFinite(v)) return; labSetUsuario(u,{ia_limite_dia_usd:v},card); };
    const ilim=document.createElement("button"); ilim.className="labToggle small"+(u.ia_ilimitado?" si":" no");
    ilim.textContent=u.ia_ilimitado?"∞ ilimitada":"poner ∞";
    ilim.onclick=()=>labSetUsuario(u,{ia_ilimitado:!u.ia_ilimitado},card);
    rowC.appendChild(lblC); rowC.appendChild(inp); rowC.appendChild(save); rowC.appendChild(ilim);
    card.appendChild(rowC);
    return card;
  }
  async function labSetUsuario(u,campos,card){
    card.classList.add("saving");
    try{
      const r=await fetch(API_LAB,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:"usuario_set", clave:LAB_CLAVE, id:u.id, campos})});
      if(r.status===401){ LAB_CLAVE=""; entrarLab(); return; }
      const d=await r.json();
      if(d && d.ok){
        Object.assign(u, campos);                 // optimista
        if(d.usuario){                             // y sincroniza con lo que confirmó el server
          u.autorizado=!!d.usuario.autorizado;
          u.ia_ilimitado=!!d.usuario.ia_ilimitado;
          u.ia_limite_dia_usd=Number(d.usuario.ia_limite_dia_usd||0);
        }
        card.replaceWith(labCardUsuario(u));
      }else{ card.classList.remove("saving"); alert("No se pudo guardar. Reintenta."); }
    }catch(_){ card.classList.remove("saving"); alert("Error de red. Reintenta."); }
  }

  $("#labEntrar").onclick=labLogin;
  $("#labClave").addEventListener("keydown",(e)=>{ if(e.key==="Enter") labLogin(); });
  window.addEventListener("hashchange",()=>{ if(location.hash==="#lab" && !MODO_LAB) entrarLab(); });

  // ───────── arranque (al final: todas las consts/funciones ya están definidas) ─────────
  (function arrancar(){
    // cuarto de pruebas (admin), oculto: si se entra por #lab, no seguir el flujo normal
    if(location.hash === "#lab"){ entrarLab(); return; }
    try{
      let s = store.get("sesion");
      if(!(s && s.materias)){
        // migración desde la versión multi-perfil (cuentas/activa)
        const cuentas = store.get("cuentas"); const activa = store.get("activa");
        if(Array.isArray(cuentas) && cuentas.length){
          s = cuentas.find(c=>String(c.id)===String(activa)) || cuentas[0];
          if(s && s.materias) store.set("sesion", s);
        }
        store.del("cuentas"); store.del("activa");
      }
      if(s && s.materias){
        SESION = s; entrarHome();
        const viejo = !s.fetched || (Date.now() - s.fetched > 4*3600*1000);
        if(viejo || !firmaSesion()) renovarFirma();
        irPendiente();   // se abrió tocando un aviso
        return;
      }
    }catch(e){
      // si algo falla al restaurar la sesión, NO congelar: mostrar la landing
      SESION=null; try{ store.del("sesion"); }catch(_){}
      $("#vHome").classList.add("hidden"); $("#vLogin").classList.add("hidden");
      $("#vLanding").classList.remove("hidden");
    }
  })();
