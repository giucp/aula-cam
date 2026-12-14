-- supabase-rutina.sql
-- Modo rutina diaria / días libres ("Tu día"): switch por alumno, libros (PDF en tramos o físicos)
-- y registro diario de los 4 bloques (lectura, movimiento, creación, orden).
-- RLS on sin políticas → solo la service key (el backend) accede, como todo el proyecto.

-- 1) Switch de modo rutina y configuración opcional por alumno
alter table public.usuarios
  add column if not exists rutina_activa boolean not null default false;

alter table public.usuarios
  add column if not exists rutina_meta jsonb;

-- 2) Libros del alumno (puede ser un PDF cargado en tramos o un libro físico con seguimiento de páginas)
create table if not exists public.rutina_libros (
  id             bigint generated always as identity primary key,
  usuario_id     bigint not null,
  titulo         text not null,
  autor          text,
  total_paginas  integer check (total_paginas is null or total_paginas > 0),
  pagina_actual  integer not null default 0 check (pagina_actual >= 0),
  tiene_pdf      boolean not null default false,
  activo         boolean not null default true,
  creado         timestamptz not null default now()
);
create index if not exists rutina_libros_usuario_activo_idx
  on public.rutina_libros (usuario_id, activo, creado desc);
alter table public.rutina_libros enable row level security;

-- 3) Tramos de texto extraídos localmente de un PDF (herramientas/cargar-libro.mjs)
--    La IA solo recibe los tramos correspondientes a las páginas leídas ese día.
create table if not exists public.rutina_libro_tramos (
  id          bigint generated always as identity primary key,
  libro_id    bigint not null references public.rutina_libros(id) on delete cascade,
  orden       integer not null,
  titulo      text,
  pag_inicio  integer not null check (pag_inicio >= 1),
  pag_fin     integer not null check (pag_fin >= pag_inicio),
  texto       text not null
);
create unique index if not exists rutina_libro_tramos_libro_orden_uidx
  on public.rutina_libro_tramos (libro_id, orden);
create index if not exists rutina_libro_tramos_rango_idx
  on public.rutina_libro_tramos (libro_id, pag_inicio, pag_fin);
alter table public.rutina_libro_tramos enable row level security;

-- 4) Registro diario de bloques completados (clave única usuario + fecha + bloque = idempotente)
create table if not exists public.rutina_registros (
  id            bigint generated always as identity primary key,
  usuario_id    bigint not null,
  fecha         date not null,
  bloque        text not null check (bloque in ('lectura', 'movimiento', 'creacion', 'orden')),
  duracion_min  integer check (duracion_min is null or (duracion_min >= 0 and duracion_min <= 240)),
  datos         jsonb not null default '{}'::jsonb,
  creado        timestamptz not null default now(),
  actualizado   timestamptz not null default now(),
  unique (usuario_id, fecha, bloque)
);
create index if not exists rutina_registros_usuario_fecha_idx
  on public.rutina_registros (usuario_id, fecha desc);
alter table public.rutina_registros enable row level security;
