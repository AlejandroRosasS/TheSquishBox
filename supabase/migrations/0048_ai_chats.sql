-- 0048 · IA en todo el admin: historial de «Pregúntale a tu negocio» e informes «Tu semana con IA».
--
-- · ai_items.kind suma 'chat': cada pregunta pagada se guarda (pregunta, respuesta, cifras, sugerencias) para volver a
--   verla sin gastar créditos. Sin esta migración el chat funciona igual, solo que no guarda el historial.
-- · ai_items.kind suma 'weekly': «Tu semana con IA» (lunes por Telegram, si la marca lo prende en Notificaciones).
-- · El resto de la Fase A (números gratis, Explícame mis ventas, Qué empujar y qué reponer, Escribirle al cliente,
--   Responder reseña, Plan de reseñas) no necesita cambios en la base: usa ai_usage (action es texto libre).
-- Se puede correr más de una vez. No redefine funciones.

alter table public.ai_items drop constraint if exists ai_items_kind_check;
alter table public.ai_items add constraint ai_items_kind_check check (kind in ('product', 'report', 'chat', 'weekly'));
