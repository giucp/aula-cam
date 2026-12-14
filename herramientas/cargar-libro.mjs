#!/usr/bin/env node
// herramientas/cargar-libro.mjs
// Extrae el texto de un PDF local página por página (usando `unpdf`), lo agrupa en tramos
// manejables y lo carga en Supabase (`rutina_libros` + `rutina_libro_tramos`) para que
// Chispa pueda hacer preguntas exactas sobre las páginas que leyó cada niña, sin spoilers.
//
// Uso:
//   node herramientas/cargar-libro.mjs "ruta/al/libro.pdf" --usuario 118 --titulo "El Principito" --autor "Antoine de Saint-Exupéry"
//
// Opciones:
//   --usuario <id>          usuario_id en Supabase (Martina = 118, Alessandra = 211)
//   --titulo <texto>        Título del libro (si se omite, usa el nombre del archivo)
//   --autor <texto>         Autor opcional
//   --tramo <n>             Páginas por tramo (default: 4)
//   --offset <n>            Ajuste de numeración si la pág. 1 del libro empieza después de portada/prólogo (default: 0)
//   --dry-run               Solo extrae y muestra resumen sin subir nada a Supabase

import fs from "node:fs";
import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";

function cargarEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = val;
  }
}

function parseArgs(argv) {
  const out = { ruta: null, usuario: null, titulo: null, autor: null, tramo: 4, offset: 0, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--usuario") out.usuario = parseInt(argv[++i], 10);
    else if (a === "--titulo") out.titulo = argv[++i];
    else if (a === "--autor") out.autor = argv[++i];
    else if (a === "--tramo") out.tramo = Math.max(1, Math.min(10, parseInt(argv[++i], 10) || 4));
    else if (a === "--offset") out.offset = parseInt(argv[++i], 10) || 0;
    else if (a === "--dry-run") out.dryRun = true;
    else if (!a.startsWith("-") && !out.ruta) out.ruta = a;
  }
  return out;
}

function limpiarPagina(s) {
  return String(s || "")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extraerPaginas(rutaPdf) {
  const buf = fs.readFileSync(rutaPdf);
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const paginas = Array.isArray(text) ? text.map(limpiarPagina) : [limpiarPagina(text)];
  return { totalPages: totalPages || paginas.length, paginas };
}

function armarTramos(paginas, tamTramo, offset) {
  const tramos = [];
  for (let i = 0; i < paginas.length; i += tamTramo) {
    const slice = paginas.slice(i, i + tamTramo);
    const pagInicio = Math.max(1, i + 1 - offset);
    const pagFin = Math.max(pagInicio, i + slice.length - offset);
    const texto = slice
      .map((t, k) => {
        const num = Math.max(1, i + k + 1 - offset);
        return t ? `[Página ${num}]\n${t}` : "";
      })
      .filter(Boolean)
      .join("\n\n");
    if (!texto.trim()) continue;
    tramos.push({
      orden: tramos.length + 1,
      titulo: pagInicio === pagFin ? `Página ${pagInicio}` : `Páginas ${pagInicio}–${pagFin}`,
      pag_inicio: pagInicio,
      pag_fin: pagFin,
      texto: texto.slice(0, 14000),
    });
  }
  return tramos;
}

async function sbFetch(url, key, endpoint, opts = {}) {
  const r = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/${endpoint}`, {
    ...opts,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  if (!r.ok) throw new Error(`Supabase ${endpoint}: HTTP ${r.status} ${await r.text()}`);
  const txt = await r.text();
  return txt ? JSON.parse(txt) : null;
}

async function main() {
  cargarEnvLocal();
  const args = parseArgs(process.argv.slice(2));
  if (!args.ruta) {
    console.error("Uso: node herramientas/cargar-libro.mjs <archivo.pdf> --usuario <id> [--titulo \"...\"] [--autor \"...\"] [--tramo 4] [--offset 0] [--dry-run]");
    process.exit(1);
  }
  const rutaAbs = path.resolve(args.ruta);
  if (!fs.existsSync(rutaAbs)) {
    console.error(`No existe el archivo: ${rutaAbs}`);
    process.exit(1);
  }

  const titulo = (args.titulo || path.basename(rutaAbs, path.extname(rutaAbs))).trim();
  console.log(`Leyendo PDF: ${rutaAbs}`);
  const { totalPages, paginas } = await extraerPaginas(rutaAbs);
  const conTexto = paginas.filter((p) => p.length > 20).length;
  const tramos = armarTramos(paginas, args.tramo, args.offset);

  console.log(`Libro: "${titulo}"${args.autor ? ` · ${args.autor}` : ""}`);
  console.log(`Páginas en PDF: ${totalPages} (${conTexto} con texto legible)`);
  console.log(`Tramos generados: ${tramos.length} (${args.tramo} págs/tramo)`);
  if (tramos.length) {
    console.log(`Muestra tramo 1 (${tramos[0].titulo}): ${tramos[0].texto.slice(0, 180).replace(/\n/g, " ")}…`);
  }

  if (conTexto < Math.max(1, Math.floor(totalPages * 0.25))) {
    console.warn("ADVERTENCIA: este PDF tiene muy poco texto seleccionable (puede ser un escaneo). En ese caso funcionará mejor el modo foto de páginas en Chispa.");
  }

  if (args.dryRun) {
    console.log("Modo --dry-run: no se subió nada a Supabase.");
    return;
  }

  if (!Number.isInteger(args.usuario)) {
    console.error("Falta --usuario <id> (ej: 118 para Martina, 211 para Alessandra).");
    process.exit(1);
  }
  const sbUrl = process.env.SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_KEY;
  if (!sbUrl || !sbKey) {
    console.error("Faltan SUPABASE_URL y/o SUPABASE_SERVICE_KEY en el entorno o en .env.local.");
    process.exit(1);
  }

  // Desactivar libro activo anterior (sin borrar su historial)
  await sbFetch(sbUrl, sbKey, `rutina_libros?usuario_id=eq.${args.usuario}&activo=is.true`, {
    method: "PATCH",
    body: JSON.stringify({ activo: false }),
  });

  // Insertar nuevo libro activo
  const [libro] = await sbFetch(sbUrl, sbKey, "rutina_libros", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      usuario_id: args.usuario,
      titulo,
      autor: args.autor ? args.autor.trim() : null,
      total_paginas: Math.max(1, totalPages - args.offset),
      pagina_actual: 0,
      tiene_pdf: tramos.length > 0,
      activo: true,
    }),
  });

  // Subir tramos en lotes de 25
  for (let i = 0; i < tramos.length; i += 25) {
    const lote = tramos.slice(i, i + 25).map((t) => ({ libro_id: libro.id, ...t }));
    await sbFetch(sbUrl, sbKey, "rutina_libro_tramos", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(lote),
    });
  }

  console.log(`Listo. Libro #${libro.id} cargado para usuario ${args.usuario} con ${tramos.length} tramos.`);
}

main().catch((e) => {
  console.error("Error:", e.message || e);
  process.exit(1);
});
