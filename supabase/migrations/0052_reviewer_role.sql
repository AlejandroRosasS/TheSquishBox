-- Perfil oculto «reviewer» (Revisor): para que un tercero (p. ej. Culqi, al revisar el cobro de planes)
-- entre al admin de una marca y vea solo Ajustes › Suscripción. No es gerencia (is_manager sigue siendo
-- owner/admin), así que no puede guardar cambios de la tienda. No se ofrece al invitar: se asigna a mano
-- y se quita desde Usuarios y accesos.
alter table public.tenant_members drop constraint if exists tenant_members_role_check;
alter table public.tenant_members add constraint tenant_members_role_check
  check (role = any (array['owner'::text, 'admin'::text, 'staff'::text, 'reviewer'::text]));
