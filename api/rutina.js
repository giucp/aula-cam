// api/rutina.js — Modo rutina diaria / días libres ("Tu día").
// Permite activar/apagar la rutina por alumno, registrar los 4 bloques diarios
// (lectura, movimiento, creación, orden), llevar progreso de libros (PDF en tramos
// o físico) y conversar con DeepSeek sobre las páginas leídas (desde texto del PDF,
// fotos de páginas físicas o resumen breve).

import { sesionDe, NO_AUTORIZADO } from "../herramientas/sesion.mjs";

const ORIGIN = "https://aula-cam.vercel.app";
const DEEPSEEK_URL = process.env.DEEPSEEK_URL || "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || "deepseek-flash";
const BLOQUES = new Set(["lectura", "movimiento", "creacion", "orden"]);
const MIME_FOTOS = new Set(["image/jpeg", "image/png", "image/webp"]);
const OFFSET_MS = -4 * 3600 * 1000; // Caracas (UTC-4)

function fechaCaracas(d = new Date()) {
  return new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}
function sumarDias(ymd, n) {
  return new Date(Date.parse(ymd + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
}
function diaSemana(ymd) {
  return new Date(Date.parse(ymd + "T12:00:00Z")).getUTCDay(); // 0=dom
}
function semanaDeHoy(hoy) {
  const dow = (diaSemana(hoy) + 6) % 7; // 0=lun .. 6=dom
  const lunes = sumarDias(hoy, -dow);
  return Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i));
}

function supabaseCfg() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  return url && key ? { url: url.replace(/\/+$/, ""), key } : null;
}
function hdr(cfg, extra) {
  return { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json", ...(extra || {}) };
}
function deepseekKey() {
  const list = [...String(process.env.DEEPSEEK_API_KEY || "").split(","), ...String(process.env.DEEPSEEK_API_KEYS || "").split(",")]
    .map((k) => k.trim()).filter(Boolean);
  return list[0] || "";
}

// ───────── tarjetas rotativas de Mente / Creación (calibradas por edad) ─────────
const TARJETAS_PRIMARIA = [
  { id: "p1", cat: "Escritura", titulo: "Final alternativo", prompt: "Piensa en una película, serie o cuento que te guste y escribe en 4 o 5 líneas un final distinto." },
  { id: "p2", cat: "Dibujo", titulo: "Dibuja sin mirar el papel", prompt: "Elige un objeto cerca de ti y dibújalo mirando solo el objeto (sin bajar la vista al papel). Luego ponle un título divertido." },
  { id: "p3", cat: "Curiosidad", titulo: "Tres cosas que no sabías", prompt: "Elige un animal o país que te llame la atención, investiga 3 datos curiosos y anota el que más te sorprendió." },
  { id: "p4", cat: "Invento", titulo: "Diseña un invento útil", prompt: "Inventa un objeto que resuelva un problema pequeño en casa. Ponle nombre y explica en dos frases cómo funciona." },
  { id: "p5", cat: "Observación", titulo: "Mapa de sonidos", prompt: "Siéntate tranquila 3 minutos, cierra los ojos y anota todos los sonidos distintos que logres identificar a tu alrededor." },
  { id: "p6", cat: "Escritura", titulo: "Carta al futuro", prompt: "Escríbete una nota corta para leerla dentro de un año: qué te gusta hacer ahora y qué te gustaría aprender." },
  { id: "p7", cat: "Lógica", titulo: "Crea un acertijo", prompt: "Inventa una adivinanza o acertijo sobre algo de tu casa y pruébalo con alguien de tu familia a ver si lo adivina." },
  { id: "p8", cat: "Dibujo", titulo: "Cómic de 3 viñetas", prompt: "Dibuja una historia cortita en 3 cuadros (inicio, sorpresa y cierre) sobre un día en la vida de tu objeto favorito." },
  { id: "p9", cat: "Curiosidad", titulo: "Receta inventada", prompt: "Crea la receta de una merienda saludable o creativa con ingredientes que haya en la cocina y ponle nombre de restaurante." },
  { id: "p10", cat: "Memoria", titulo: "Top 5 del mes", prompt: "Haz tu lista de 5 cosas buenas que te pasaron últimamente (canciones, momentos, comidas o planes)." },
  { id: "p11", cat: "Dibujo", titulo: "Portada nueva", prompt: "Imagina una portada distinta para el libro que estás leyendo o tu película favorita y haz un boceto rápido." },
  { id: "p12", cat: "Escritura", titulo: "Historia en 5 palabras", prompt: "Elige 5 palabras al azar (por ejemplo: llave, nube, mapa, gato, reloj) y arma un microcuento que las incluya todas." },
];

const TARJETAS_BACHILLERATO = [
  { id: "b1", cat: "Escritura", titulo: "Microcuento en 60 palabras", prompt: "Escribe una historia completa (inicio, giro y cierre) que no pase de 60 palabras. Cada palabra cuenta." },
  { id: "b2", cat: "Curiosidad", titulo: "Pregunta profunda", prompt: "Elige algo cotidiano que nunca te has detenido a entender (¿por qué soñamos?, ¿cómo funciona el Wi-Fi?) y resúmelo en tus palabras." },
  { id: "b3", cat: "Fotografía", titulo: "Luz y perspectiva", prompt: "Toma 3 fotos creativas dentro de casa jugando con sombras, reflejos o ángulos distintos, y elige cuál quedó mejor y por qué." },
  { id: "b4", cat: "Diseño", titulo: "Rediseña algo cotidiano", prompt: "Elige un objeto o una app que uses a diario y propón 2 mejoras reales que lo harían mucho mejor." },
  { id: "b5", cat: "Escritura", titulo: "Reseña express", prompt: "Escribe una reseña honesta (sin spoilers) de la última serie, canción o película que viste, y ponle puntaje del 1 al 10." },
  { id: "b6", cat: "Lógica", titulo: "Reto de estrategia", prompt: "Resuelve un sudoku, crucigrama, ajedrez rápido o acertijo lógico de 10 minutos y anota qué estrategia te funcionó." },
  { id: "b7", cat: "Idiomas", titulo: "Traduce una estrofa", prompt: "Elige una estrofa de una canción en inglés que te guste, busca qué significa de verdad y anota 3 expresiones nuevas." },
  { id: "b8", cat: "Dibujo", titulo: "Boceto de 10 minutos", prompt: "Haz un boceto rápido a lápiz o en papel de un rincón de tu casa, un personaje o un diseño de ropa/arquitectura." },
  { id: "b9", cat: "Reflexión", titulo: "Lista de ideas futuras", prompt: "Anota 3 habilidades que te gustaría aprender este año (cocinar algo, editar video, un instrumento, un idioma) y cuál sería el primer paso." },
  { id: "b10", cat: "Curiosidad", titulo: "Dato para la cena", prompt: "Investiga un hecho histórico o científico sorprendente y prepáralo en 3 frases claras para contarlo hoy en familia." },
  { id: "b11", cat: "Escritura", titulo: "Diálogo imposible", prompt: "Escribe un diálogo corto entre dos personajes de mundos distintos (de libros, series o historia) que se encuentran por casualidad." },
  { id: "b12", cat: "Creatividad", titulo: "Playlist con historia", prompt: "Arma una mini lista de 4 canciones que representen un estado de ánimo o una historia, y explica en una línea por qué elegiste cada una." },
];

const SUGERENCIAS_ORDEN = [
  "Ordenar mi escritorio o mesa",
  "Arreglar mi cuarto y tender la cama",
  "Organizar ropa, zapatos o libros",
  "Ayudar a preparar o recoger una comida",
  "Regar una planta o atender a la mascota",
  "Limpiar y ordenar un espacio común",
];

function esBachillerato(grado) {
  const g = String(grado || "").toLowerCase();
  return /a[ñn]o|bachiller|media|secundaria|1er|2do|3er|4to|5to a/.test(g) && !/grado|primaria/.test(g);
}
function tarjetasDelDia(hoy, uid, grado) {
  const pool = esBachillerato(grado) ? TARJETAS_BACHILLERATO : TARJETAS_PRIMARIA;
  const diaNum = Math.floor(Date.parse(hoy + "T12:00:00Z") / 864e5);
  const start = ((diaNum * 3) + (Number(uid) % pool.length)) % pool.length;
  return [0, 1, 2].map((k) => pool[(start + k) % pool.length]);
}

function limpiarFotos(fotos) {
  if (!Array.isArray(fotos)) return [];
  const out = [];
  for (const f of fotos) {
    if (out.length >= 2) break;
    if (!f || typeof f !== "object") continue;
    const mime = String(f.mime || "").toLowerCase();
    const data = typeof f.data === "string" ? f.data : "";
    if (!MIME_FOTOS.has(mime) || !data || data.length > 5_500_000) continue;
    out.push({ mime, data });
  }
  return out;
}

async function pedirDeepSeekJSON(contenido, maxTokens = 4000) {
  const key = deepseekKey();
  if (!key) throw new Error("Falta DEEPSEEK_API_KEY en el servidor.");
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(DEEPSEEK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages: [{ role: "user", content: contenido }],
        temperature: 0.7,
        reasoning_effort: "low",
        response_format: { type: "json_object" },
        max_tokens: maxTokens,
      }),
      signal: ctrl.signal,
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error((d && d.error && d.error.message) || `DeepSeek HTTP ${r.status}`);
    const txt = String(d.choices?.[0]?.message?.content || "").replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(txt || "{}");
    return parsed;
  } finally {
    clearTimeout(to);
  }
}

async function leerTramos(cfg, libroId, pagDesde, pagHasta) {
  if (!libroId) return "";
  const r = await fetch(
    `${cfg.url}/rest/v1/rutina_libro_tramos?libro_id=eq.${libroId}&pag_inicio=lte.${pagHasta}&pag_fin=gte.${pagDesde}&order=orden.asc&select=titulo,pag_inicio,pag_fin,texto&limit=10`,
    { headers: hdr(cfg) }
  );
  if (!r.ok) return "";
  const rows = await r.json().catch(() => []);
  if (!Array.isArray(rows) || !rows.length) return "";
  let txt = rows.map((x) => x.texto || "").join("\n\n");
  if (txt.length > 14000) txt = txt.slice(0, 14000) + "\n[…fragmento recortado]";
  return txt;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", ORIGIN);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-chispa-sesion");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Solo POST" });

  const cfg = supabaseCfg();
  const b = req.body || {};
  const accion = b.accion;
  const uid = parseInt(b.usuario_id, 10);
  if (!cfg || !Number.isInteger(uid)) {
    return res.status(200).json({ ok: false, activa: false, error: "Sin configuración" });
  }
  if (sesionDe(req, uid) == null) return res.status(401).json(NO_AUTORIZADO);

  const hoy = fechaCaracas();

  try {
    // ── 1) ESTADO COMPLETO PARA INICIO ──
    if (accion === "estado") {
      const sem = semanaDeHoy(hoy);
      const desde = sem[0];
      const [uRes, regRes, libRes] = await Promise.all([
        fetch(`${cfg.url}/rest/v1/usuarios?id=eq.${uid}&select=nombre,grado,rutina_activa,rutina_meta`, { headers: hdr(cfg) }),
        fetch(`${cfg.url}/rest/v1/rutina_registros?usuario_id=eq.${uid}&fecha=gte.${desde}&order=fecha.asc,creado.asc&select=id,fecha,bloque,duracion_min,datos,creado`, { headers: hdr(cfg) }),
        fetch(`${cfg.url}/rest/v1/rutina_libros?usuario_id=eq.${uid}&order=activo.desc,creado.desc&limit=10&select=id,titulo,autor,total_paginas,pagina_actual,tiene_pdf,activo,creado`, { headers: hdr(cfg) }),
      ]);

      // Degradación amable si falta correr supabase-rutina.sql
      if (!uRes.ok || !regRes.ok || !libRes.ok) {
        return res.status(200).json({
          ok: true,
          sinTablas: true,
          activa: false,
          hoy,
          registrosHoy: {},
          semana: sem.map((f) => ({ fecha: f, hechos: 0, esHoy: f === hoy })),
          diasCumplidos: 0,
          metaDias: 5,
          libro: null,
          libros: [],
          tarjetasHoy: tarjetasDelDia(hoy, uid, ""),
          sugerenciasOrden: SUGERENCIAS_ORDEN,
        });
      }

      const [uArr, regs, libros] = await Promise.all([uRes.json(), regRes.json(), libRes.json()]);
      const u = (Array.isArray(uArr) && uArr[0]) || {};
      const registros = Array.isArray(regs) ? regs : [];
      const registrosHoy = {};
      const porDia = {};
      for (const r of registros) {
        const f = String(r.fecha || "").slice(0, 10);
        if (!porDia[f]) porDia[f] = new Set();
        porDia[f].add(r.bloque);
        if (f === hoy) registrosHoy[r.bloque] = r;
      }
      const semana = sem.map((f) => ({
        fecha: f,
        hechos: porDia[f] ? porDia[f].size : 0,
        bloques: porDia[f] ? [...porDia[f]] : [],
        esHoy: f === hoy,
      }));
      // Un día cuenta como cumplido cuando completa al menos 3 de los 4 bloques (flexible y motivador)
      const diasCumplidos = semana.filter((d) => d.hechos >= 3).length;
      const metaDias = Math.max(1, Math.min(7, Number(u.rutina_meta?.dias_meta) || 5));
      const listaLibros = Array.isArray(libros) ? libros : [];
      const libro = listaLibros.find((x) => x.activo) || listaLibros[0] || null;

      return res.status(200).json({
        ok: true,
        activa: !!u.rutina_activa,
        meta: u.rutina_meta || null,
        hoy,
        registrosHoy,
        semana,
        diasCumplidos,
        metaDias,
        libro,
        libros: listaLibros,
        tarjetasHoy: tarjetasDelDia(hoy, uid, u.grado),
        sugerenciasOrden: SUGERENCIAS_ORDEN,
      });
    }

    // ── 2) ENCENDER / APAGAR MODO RUTINA ──
    if (accion === "switch") {
      const activa = !!b.activa;
      const r = await fetch(`${cfg.url}/rest/v1/usuarios?id=eq.${uid}`, {
        method: "PATCH",
        headers: hdr(cfg),
        body: JSON.stringify({ rutina_activa: activa }),
      });
      if (!r.ok) {
        const t = await r.text().catch(() => "");
        return res.status(200).json({ ok: false, error: t || `HTTP ${r.status}` });
      }
      return res.status(200).json({ ok: true, activa });
    }

    // ── 3) GUARDAR O ACTUALIZAR LIBRO FÍSICO ──
    if (accion === "libro_guardar") {
      const titulo = String(b.titulo || "").trim().slice(0, 140);
      if (!titulo) return res.status(400).json({ ok: false, error: "Escribe el título del libro." });
      const autor = String(b.autor || "").trim().slice(0, 100) || null;
      const totalPaginas = b.total_paginas ? Math.max(1, Math.min(5000, parseInt(b.total_paginas, 10) || 0)) : null;
      const paginaActual = Math.max(0, Math.min(5000, parseInt(b.pagina_actual, 10) || 0));

      // Desactiva el libro activo anterior (si no estamos editando el mismo id)
      const editId = parseInt(b.id, 10);
      if (Number.isInteger(editId)) {
        const r = await fetch(`${cfg.url}/rest/v1/rutina_libros?id=eq.${editId}&usuario_id=eq.${uid}`, {
          method: "PATCH",
          headers: hdr(cfg, { Prefer: "return=representation" }),
          body: JSON.stringify({ titulo, autor, total_paginas: totalPaginas, pagina_actual: paginaActual, activo: true }),
        });
        if (!r.ok) throw new Error(`libro_guardar patch: HTTP ${r.status}`);
        const rows = await r.json();
        return res.status(200).json({ ok: true, libro: rows[0] || null });
      }

      await fetch(`${cfg.url}/rest/v1/rutina_libros?usuario_id=eq.${uid}&activo=is.true`, {
        method: "PATCH",
        headers: hdr(cfg),
        body: JSON.stringify({ activo: false }),
      });
      const r = await fetch(`${cfg.url}/rest/v1/rutina_libros`, {
        method: "POST",
        headers: hdr(cfg, { Prefer: "return=representation" }),
        body: JSON.stringify({
          usuario_id: uid,
          titulo,
          autor,
          total_paginas: totalPaginas,
          pagina_actual: paginaActual,
          tiene_pdf: false,
          activo: true,
        }),
      });
      if (!r.ok) throw new Error(`libro_guardar insert: HTTP ${r.status}`);
      const rows = await r.json();
      return res.status(200).json({ ok: true, libro: rows[0] || null });
    }

    // ── 4) COMPLETAR / ACTUALIZAR UN BLOQUE DE HOY ──
    if (accion === "completar") {
      const bloque = String(b.bloque || "").trim();
      if (!BLOQUES.has(bloque)) return res.status(400).json({ ok: false, error: "Bloque inválido" });
      const dur = b.duracion_min == null || b.duracion_min === "" ? null : Math.max(0, Math.min(240, parseInt(b.duracion_min, 10) || 0));
      const datos = (b.datos && typeof b.datos === "object" && !Array.isArray(b.datos)) ? b.datos : {};

      const fila = {
        usuario_id: uid,
        fecha: hoy,
        bloque,
        duracion_min: dur,
        datos,
        actualizado: new Date().toISOString(),
      };
      const r = await fetch(`${cfg.url}/rest/v1/rutina_registros?on_conflict=usuario_id,fecha,bloque`, {
        method: "POST",
        headers: hdr(cfg, { Prefer: "resolution=merge-duplicates,return=representation" }),
        body: JSON.stringify(fila),
      });
      if (!r.ok) throw new Error(`completar: HTTP ${r.status} ${await r.text()}`);
      const rows = await r.json();

      // Si es lectura y trae libro_id + pag_hasta, actualiza la página actual del libro
      if (bloque === "lectura" && datos.libro_id && Number.isFinite(Number(datos.pag_hasta))) {
        const lid = parseInt(datos.libro_id, 10);
        const pagHasta = Math.max(0, parseInt(datos.pag_hasta, 10));
        if (Number.isInteger(lid) && pagHasta > 0) {
          await fetch(`${cfg.url}/rest/v1/rutina_libros?id=eq.${lid}&usuario_id=eq.${uid}`, {
            method: "PATCH",
            headers: hdr(cfg),
            body: JSON.stringify({ pagina_actual: pagHasta }),
          }).catch(() => {});
        }
      }

      return res.status(200).json({ ok: true, registro: rows[0] || fila });
    }

    // ── 5) DESMARCAR UN BLOQUE DE HOY ──
    if (accion === "desmarcar") {
      const bloque = String(b.bloque || "").trim();
      if (!BLOQUES.has(bloque)) return res.status(400).json({ ok: false, error: "Bloque inválido" });
      const r = await fetch(`${cfg.url}/rest/v1/rutina_registros?usuario_id=eq.${uid}&fecha=eq.${hoy}&bloque=eq.${bloque}`, {
        method: "DELETE",
        headers: hdr(cfg),
      });
      if (!r.ok) throw new Error(`desmarcar: HTTP ${r.status}`);
      return res.status(200).json({ ok: true });
    }

    // ── 6) LECTURA IA: GENERAR 2 PREGUNTAS DEL FRAGMENTO LEÍDO ──
    if (accion === "lectura_preguntar") {
      const libroId = parseInt(b.libro_id, 10) || null;
      const titulo = String(b.titulo || "").trim().slice(0, 140) || "tu libro";
      const pagDesde = Math.max(1, parseInt(b.pag_desde, 10) || 1);
      const pagHasta = Math.max(pagDesde, parseInt(b.pag_hasta, 10) || pagDesde);
      const resumenLibre = String(b.resumen_libre || "").trim().slice(0, 600);
      const fotos = limpiarFotos(b.fotos);

      const uRes = await fetch(`${cfg.url}/rest/v1/usuarios?id=eq.${uid}&select=nombre,grado`, { headers: hdr(cfg) });
      const u = uRes.ok ? ((await uRes.json())[0] || {}) : {};
      const nombre = String(u.nombre || "").trim().split(/\s+/)[0] || "";
      const nivel = esBachillerato(u.grado)
        ? "estudiante de bachillerato (12-14 años): tono cercano, inteligente, respetuoso y cero infantil"
        : "estudiante de 5to/6to grado (10-11 años): tono cálido, claro, curioso y sin infantilismos exagerados";

      const tramosTxt = libroId ? await leerTramos(cfg, libroId, pagDesde, pagHasta) : "";
      const fuente = tramosTxt ? "pdf" : fotos.length ? "foto" : "libre";

      if (fuente === "libre" && !resumenLibre) {
        return res.status(400).json({
          ok: false,
          error: "Sube 1 o 2 fotos de las páginas que leíste o escribe una frase de lo que pasó para poder preguntarte.",
        });
      }

      const instruccion = [
        `Eres un acompañante de lectura para ${nombre || "una estudiante"} (${nivel}).`,
        `Acaba de leer "${titulo}" (páginas ${pagDesde} a ${pagHasta}).`,
        fuente === "pdf"
          ? "Te doy el texto EXACTO de esas páginas. Basa tus preguntas ÚNICAMENTE en ese fragmento. Prohibido mencionar o adelantar nada que ocurra después (CERO spoilers)."
          : fuente === "foto"
          ? "Te envío 1 o 2 fotos de las páginas que leyó. Lee cuidadosamente el texto de las fotos y basa tus preguntas ÚNICAMENTE en lo que aparece allí."
          : "No tengo el libro en PDF; te doy lo que ella contó brevemente de lo que leyó. Haz preguntas curiosas a partir de su comentario sin inventar hechos que no estén ahí.",
        "",
        "Devuelve SOLO un JSON válido con esta forma exacta:",
        '{ "saludo": "una frase breve y cálida celebrando su lectura", "concreta": "1 pregunta concreta y verificable sobre un hecho o detalle del fragmento leído", "abierta": "1 pregunta abierta de opinión, imaginación o conexión personal sobre ese fragmento" }',
        "Reglas: español neutro (tuteo), sin emojis, preguntas breves y fáciles de responder en 1 o 2 líneas.",
      ].join("\n");

      const contenido = [{ type: "text", text: instruccion }];
      if (fuente === "pdf") {
        contenido.push({ type: "text", text: `\n=== FRAGMENTO LEÍDO (págs. ${pagDesde}–${pagHasta}) ===\n${tramosTxt}` });
      } else if (fuente === "foto") {
        if (resumenLibre) contenido.push({ type: "text", text: `\nNota opcional de la estudiante: ${resumenLibre}` });
        for (const f of fotos) {
          contenido.push({ type: "image_url", image_url: { url: `data:${f.mime};base64,${f.data}` } });
        }
      } else {
        contenido.push({ type: "text", text: `\nLo que ella contó que pasó en las páginas ${pagDesde}–${pagHasta}:\n${resumenLibre}` });
      }

      const ia = await pedirDeepSeekJSON(contenido, 4000);
      if (!ia || !ia.concreta || !ia.abierta) {
        throw new Error("No se pudieron armar las preguntas de lectura.");
      }
      return res.status(200).json({
        ok: true,
        fuente,
        saludo: String(ia.saludo || "").trim(),
        concreta: String(ia.concreta || "").trim(),
        abierta: String(ia.abierta || "").trim(),
      });
    }

    // ── 7) LECTURA IA: RESPONDER Y CERRAR EL BLOQUE DE LECTURA ──
    if (accion === "lectura_responder") {
      const libroId = parseInt(b.libro_id, 10) || null;
      const titulo = String(b.titulo || "").trim().slice(0, 140) || "tu libro";
      const pagDesde = Math.max(1, parseInt(b.pag_desde, 10) || 1);
      const pagHasta = Math.max(pagDesde, parseInt(b.pag_hasta, 10) || pagDesde);
      const dur = b.duracion_min == null || b.duracion_min === "" ? 15 : Math.max(0, Math.min(240, parseInt(b.duracion_min, 10) || 15));
      const fuente = String(b.fuente || "libre");
      const preguntas = b.preguntas || {};
      const respuestas = b.respuestas || {};
      const respConcreta = String(respuestas.concreta || "").trim().slice(0, 800);
      const respAbierta = String(respuestas.abierta || "").trim().slice(0, 800);

      if (!respConcreta && !respAbierta) {
        return res.status(400).json({ ok: false, error: "Escribe tus respuestas para cerrar la lectura." });
      }

      const [uRes, tramosTxt] = await Promise.all([
        fetch(`${cfg.url}/rest/v1/usuarios?id=eq.${uid}&select=nombre,grado`, { headers: hdr(cfg) }),
        libroId && fuente === "pdf" ? leerTramos(cfg, libroId, pagDesde, pagHasta) : Promise.resolve(""),
      ]);
      const u = uRes.ok ? ((await uRes.json())[0] || {}) : {};
      const nombre = String(u.nombre || "").trim().split(/\s+/)[0] || "";
      const nivel = esBachillerato(u.grado)
        ? "estudiante de bachillerato (12-14 años)"
        : "estudiante de 5to/6to grado (10-11 años)";

      const prompt = [
        `Eres un acompañante de lectura cercano y genuino para ${nombre || "una estudiante"} (${nivel}).`,
        `Acaba de leer "${titulo}" (páginas ${pagDesde}–${pagHasta}) y respondió tus dos preguntas:`,
        `1) Pregunta concreta: ${String(preguntas.concreta || "")}`,
        `   Su respuesta: ${respConcreta || "(sin respuesta)"}`,
        `2) Pregunta abierta: ${String(preguntas.abierta || "")}`,
        `   Su respuesta: ${respAbierta || "(sin respuesta)"}`,
        tramosTxt ? `\n=== FRAGMENTO DEL LIBRO (para verificar la pregunta concreta sin spoilers) ===\n${tramosTxt}` : "",
        "",
        "Devuelve SOLO un JSON válido:",
        '{ "acierto_concreta": "bien" | "cerca" | "revisar", "feedback": "2 a 3 frases cálidas y naturales comentando sus dos respuestas. Si falló un detalle en la pregunta concreta, acláralo con amabilidad sin tono de examen; valora su opinión en la pregunta abierta." }',
        "Reglas: español neutro (tuteo), sin emojis, sin spoilers.",
      ].join("\n");

      let feedback = "Excelente lectura hoy. Gracias por compartir lo que pensaste de estas páginas.";
      let acierto = "bien";
      try {
        const ia = await pedirDeepSeekJSON([{ type: "text", text: prompt }], 3000);
        if (ia && ia.feedback) feedback = String(ia.feedback).trim();
        if (ia && ["bien", "cerca", "revisar"].includes(ia.acierto_concreta)) acierto = ia.acierto_concreta;
      } catch (_) {
        // Aunque falle la IA al responder, guardamos igual su lectura y respuestas
      }

      const datos = {
        libro_id: libroId,
        titulo,
        pag_desde: pagDesde,
        pag_hasta: pagHasta,
        fuente,
        preguntas: { concreta: String(preguntas.concreta || ""), abierta: String(preguntas.abierta || "") },
        respuestas: { concreta: respConcreta, abierta: respAbierta },
        acierto_concreta: acierto,
        feedback,
      };

      const fila = {
        usuario_id: uid,
        fecha: hoy,
        bloque: "lectura",
        duracion_min: dur,
        datos,
        actualizado: new Date().toISOString(),
      };
      const r = await fetch(`${cfg.url}/rest/v1/rutina_registros?on_conflict=usuario_id,fecha,bloque`, {
        method: "POST",
        headers: hdr(cfg, { Prefer: "resolution=merge-duplicates,return=representation" }),
        body: JSON.stringify(fila),
      });
      if (!r.ok) throw new Error(`lectura_responder save: HTTP ${r.status}`);
      const rows = await r.json();

      if (libroId && pagHasta > 0) {
        await fetch(`${cfg.url}/rest/v1/rutina_libros?id=eq.${libroId}&usuario_id=eq.${uid}`, {
          method: "PATCH",
          headers: hdr(cfg),
          body: JSON.stringify({ pagina_actual: pagHasta }),
        }).catch(() => {});
      }

      return res.status(200).json({ ok: true, acierto_concreta: acierto, feedback, registro: rows[0] || fila });
    }

    return res.status(400).json({ ok: false, error: "Acción inválida" });
  } catch (e) {
    return res.status(200).json({ ok: false, error: String(e.message || e) });
  }
}
