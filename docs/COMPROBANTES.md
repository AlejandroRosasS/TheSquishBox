# Comprobantes SUNAT de los planes (Shopin)

Solo las suscripciones que cobra Shopin con la cuenta Culqi de la empresa (un único RUC emisor).
No incluye las ventas de las tiendas.

## Fase 1: emisión manual en SUNAT SOL (actual)

1. **Cobro.** `src/lib/billing/server.ts` guarda cada intento en `billing_charges` con estado `processing`
   **antes** de llamar a Culqi. El id del intento viaja en la metadata del cargo (`attempt`).
   - Aprobado: `billing_charge_paid()` marca la fila como pagada y crea el comprobante pendiente (`billing_invoices`).
   - Rechazado: la fila queda `failed` y no se crea ningún comprobante.
   - Sin respuesta o con un 5xx: la fila queda `processing` («por confirmar»). La marca no se vuelve a cobrar
     (`billing_charges_one_open`) hasta que el webhook o Shopin › Cobros lo resuelvan.
2. **Confirmación por más de una vía.** La respuesta de Culqi, el webhook `/shopin/culqi/webhook`
   (`charge.creation.succeeded` en la cuenta Culqi de la empresa) y «Sí se cobró» en Shopin › Cobros llaman a
   `billing_charge_paid()`. Un `chr_` = una fila pagada = un comprobante (índices únicos y `FOR UPDATE`).
3. **Foto de los datos.** El comprobante copia el receptor (boleta o factura, documento, nombre, dirección y correo) y
   el monto con el IGV separado. Si la marca edita su perfil después, el comprobante pendiente no cambia.
4. **Aviso al contador.** Un correo (Resend) con link a `/shopin/comprobantes/<id>`. Si falla, el comprobante sigue
   igual y el aviso se reintenta en el cron de avisos (cada 15 min, con espera creciente) o con «Reenviar aviso».
   Los cobros de prueba avisan solo a los dueños de Shopin.
5. **Reserva.** «Tomar para emitir en SOL» = `billing_invoice_claim()`: pasa de `pending` a `manual` en un solo UPDATE.
   Solo quien consigue la reserva sigue. Luego se registra tipo, serie, correlativo y fecha (`billing_invoice_issue()`,
   solo si el caso está reservado para SOL). Para devolverlo a pendiente hay que confirmar que NO se emitió en SOL.
6. **Numeración.** Único por (RUC emisor, tipo, serie, correlativo). SOL usa E001 (facturas) y EB01 (boletas).
   Las series de la emisión automática (fase 2) quedan reservadas y el contador no puede usarlas.

### Acceso del contador

Perfil **Contador** (`accountant` en `platform_admins`): solo ve Shopin › Comprobantes. Necesita su código de verificación (TOTP) como todos.

Se da desde **Shopin › Usuarios** (solo Dueños): correo, perfil Contador y «Dar acceso». Le llega un correo para crear su contraseña; al entrar la primera vez configura la app de autenticación. Desde la misma pantalla se cambia el perfil, se reenvía el enlace o se quita el acceso. Todo queda en `platform_audit`.

### Configuración

- Migración `supabase/migrations/0035_invoices.sql` (se puede correr más de una vez).
- Shopin › Comprobantes › Ajustes: RUC y razón social del emisor, correos del contador.
- Opcional: webhook de la cuenta Culqi de la empresa → `https://<shopin>/shopin/culqi/webhook`, evento `charge.creation.succeeded`.
- Opcional: `SHOPIN_URL` (proyecto Vercel shopin) si Shopin cambia de dominio. Por defecto `https://shopin.prep4sales.com`.
- Sin variables nuevas obligatorias: usa `RESEND_API_KEY`, `ALERTS_FROM_EMAIL`, `SUPABASE_SECRET_KEY` y `CRON_SECRET`, que ya existen.

### Pruebas

- `npm test`: reglas (RUC, boleta/factura, IGV, series, correlativo, reintentos).
- `scripts/test-invoicing-db.sh`: corre 0032 + 0035 en un Postgres local y prueba los candados con procesos en paralelo
  (avisos duplicados, reservas a la vez, mismo número en la misma serie). Nunca apunta a Supabase.

## Fase 2 (pendiente): emisión automática con SEE del Contribuyente

Solo cuando el contador confirme que el RUC puede enviar directo a SUNAT (sin OSE) y estén el certificado digital
(CDT gratuito de SUNAT) y un usuario SOL secundario. Plan: XML UBL 2.1 firmado en Node (Next.js en Vercel, sin PHP),
series propias (p. ej. F001/B001) con correlativo asignado en la base antes del primer envío, XML y CDR guardados,
estados aceptado/rechazado/incierto, probado contra el entorno beta de SUNAT. La reserva `auto` ya existe en la base.
