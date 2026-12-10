import {
    getMetaMovimiento,
    etiquetaAlmacen,
    calcularFaltantesFactura
  } from './movimientos.js';
  
  function escapeHtml(val = '') {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  
  function formatFechaHora(ts) {
    if (!ts) return '-';
    try {
      return new Date(ts).toLocaleString('es-VE', {
        timeZone: 'America/Caracas',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return new Date(ts).toLocaleString('es-VE');
    }
  }
  
  export function prepararFilaMovimientoExport(m) {
    const meta = getMetaMovimiento(m);
    const itemsObj = m.items || m.carritoObj || {};
    const entradas = Object.entries(itemsObj).filter(([, q]) => Number(q) > 0);
    const totalUnidades = entradas.reduce((acc, [, q]) => acc + (Number(q) || 0), 0);
    const productosLista = entradas.map(([k, q]) => {
      const [nombre = k, presentacion = ''] = String(k).split('|');
      return {
        qty: Number(q) || 0,
        nombre: nombre.trim(),
        presentacion: presentacion.trim()
      };
    });
    const detalleProductos = entradas
      .map(([k, q]) => `${q}x ${k.replace('|', ' - ')}`)
      .join(' | ');
  
    const faltantes = meta.esIngreso ? calcularFaltantesFactura(m.facturaDetalle) : [];
    const faltantesLista = faltantes.map((f) => {
      const [nombre = f.llaveCatalogo, presentacion = ''] = String(f.llaveCatalogo || '').split('|');
      return {
        faltante: f.faltante,
        nombre: nombre.trim(),
        presentacion: presentacion.trim(),
        recibida: f.cantidadRecibida,
        facturada: f.cantidadFacturada
      };
    });
    const detalleFaltantes = faltantes
      .map((f) => `${f.faltante}x ${f.llaveCatalogo.replace('|', ' - ')} (${f.cantidadRecibida}/${f.cantidadFacturada})`)
      .join(' | ');
  
    let tipoEtiqueta = meta.tipo;
    let colorBg = '#f8fafc';
    let colorText = '#334155';
    let colorBorder = '#64748b';
    let origenLabel = '-';
    let destinoLabel = '-';
  
    if (meta.esIngreso) {
      tipoEtiqueta = 'INGRESO';
      colorBg = '#ecfdf5';
      colorText = '#047857';
      colorBorder = '#059669';
      origenLabel = m.proveedorFactura || 'Proveedor / Fábrica';
      destinoLabel = etiquetaAlmacen(meta.destinoKey);
    } else if (meta.esSalida) {
      tipoEtiqueta = 'SALIDA / MERMA';
      colorBg = '#fef2f2';
      colorText = '#b91c1c';
      colorBorder = '#dc2626';
      origenLabel = etiquetaAlmacen(meta.origenKey);
      destinoLabel = m.motivoSalida || 'Ajuste / Merma';
    } else if (meta.esTransferencia) {
      const esR2E = meta.direccionTransferencia === 'RECEPCION_A_ENVIOS';
      tipoEtiqueta = esR2E ? 'TRASPASO (RECEP. → ENVÍOS)' : 'TRASPASO (ENVÍOS → RECEP.)';
      colorBg = esR2E ? '#eef2ff' : '#faf5ff';
      colorText = esR2E ? '#4338ca' : '#7e22ce';
      colorBorder = esR2E ? '#4f46e5' : '#9333ea';
      origenLabel = etiquetaAlmacen(meta.origenKey);
      destinoLabel = etiquetaAlmacen(meta.destinoKey);
    }
  
    const fotos = Array.isArray(m.fotos) ? m.fotos : m.foto ? [m.foto] : [];
    const soportes = [];
    if (m.facturaUrl) soportes.push(`Factura: ${m.facturaUrl}`);
    fotos.forEach((u, idx) => soportes.push(`Foto ${idx + 1}: ${u}`));
  
    return {
      id: m.id || '',
      fecha: formatFechaHora(m.fechaCreacion),
      tipoEtiqueta,
      colorBg,
      colorText,
      colorBorder,
      origenLabel,
      destinoLabel,
      estatus: meta.esCompletado ? 'COMPLETADO' : 'PENDIENTE',
      motivo: m.motivoSalida || (meta.esIngreso ? (m.estadoRecepcion || 'COMPLETA') : '-'),
      factura: [m.numeroFactura ? `Fact. ${m.numeroFactura}` : '', m.proveedorFactura || ''].filter(Boolean).join(' - ') || '-',
      estadoRecepcion: meta.esIngreso ? (m.estadoRecepcion || 'COMPLETA') : '-',
      productosLista,
      detalleProductos: detalleProductos || '-',
      totalUnidades,
      faltantesLista,
      detalleFaltantes: detalleFaltantes || '-',
      nota: m.nota || '-',
      creadoPor: m.creadoPor || '-',
      aprobadoPor: m.aprobadoPor || (m.editadoPor ? `Edit: ${m.editadoPor}` : '-'),
      soportesTexto: soportes.join(' | ') || '-',
      facturaUrl: m.facturaUrl || '',
      fotosCount: fotos.length
    };
  }
  
  function normalizarResumenMovs(resumen = {}) {
    return {
      ingresos: Number(resumen.ingresos ?? resumen.ingresosCount ?? 0) || 0,
      unidadesIngresos: Number(resumen.unidadesIngresos ?? resumen.ingresosUds ?? 0) || 0,
      traspasosEnvRec: Number(resumen.traspasosEnvRec ?? 0) || 0,
      traspasosRecEnv: Number(resumen.traspasosRecEnv ?? 0) || 0,
      salidas: Number(resumen.salidas ?? resumen.salidasCount ?? 0) || 0,
      unidadesSalidas: Number(resumen.unidadesSalidas ?? resumen.salidasUds ?? 0) || 0,
      pendientes: Number(resumen.pendientes ?? resumen.pendientesCount ?? 0) || 0,
      incompletas: Number(resumen.incompletas ?? resumen.ingresosIncompletos ?? 0) || 0
    };
  }
  
  /**
   * Descarga un archivo HTML estilizado compatible con Excel (.xls).
   */
  export function descargarArchivoExcel(html, nombreArchivo) {
    const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = nombreArchivo.endsWith('.xls') ? nombreArchivo : `${nombreArchivo}.xls`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  
  /**
   * Abre una ventana limpia lista para guardar o imprimir como PDF.
   */
  export function abrirVentanaPdf(html, dialogs) {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      dialogs?.alert?.(
        'Tu navegador bloqueó la ventana emergente. Permite ventanas emergentes para este sitio e intenta nuevamente.',
        'Ventana Bloqueada'
      );
      return false;
    }
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      try {
        printWindow.print();
      } catch (err) {
        console.error('Error al invocar print():', err);
      }
    }, 550);
    return true;
  }
  
  /**
   * Genera el contenido HTML compatible con Excel (.xls) estilizado con colores por tipo de movimiento.
   */
  export function generarHtmlExcelMovimientos({
    movimientos = [],
    resumen = {},
    filtros = {}
  } = {}) {
    const filas = movimientos.map(prepararFilaMovimientoExport);
    const kpi = normalizarResumenMovs(resumen);
    const fechaDesde = filtros.fechaInicio || 'Inicio';
    const fechaHasta = filtros.fechaFin || 'Hoy';
    const generacion = formatFechaHora(Date.now());
  
    const rowsHtml = filas
      .map(
        (f, idx) => `
        <tr>
          <td style="text-align:center; border:1px solid #cbd5e1; padding:6px;">${idx + 1}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; white-space:nowrap;">${escapeHtml(f.fecha)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; background:${f.colorBg}; color:${f.colorText}; font-weight:bold;">${escapeHtml(f.tipoEtiqueta)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.origenLabel)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.destinoLabel)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; text-align:center; font-weight:bold; color:${f.estatus === 'COMPLETADO' ? '#047857' : '#b45309'};">${escapeHtml(f.estatus)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.motivo)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.factura)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.detalleProductos)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; text-align:center; font-weight:bold;">${f.totalUnidades}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; color:${f.detalleFaltantes !== '-' ? '#b45309' : '#64748b'};">${escapeHtml(f.detalleFaltantes)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.nota)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.creadoPor)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.aprobadoPor)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; font-size:10px;">${escapeHtml(f.soportesTexto)}</td>
        </tr>`
      )
      .join('');
  
    return `<!DOCTYPE html>
  <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
  <head>
    <meta charset="UTF-8" />
    <style>
      body { font-family: Arial, sans-serif; font-size: 11px; color: #0f172a; }
      table { border-collapse: collapse; width: 100%; }
      th { background: #0f172a; color: #ffffff; font-weight: bold; padding: 8px 6px; border: 1px solid #0f172a; text-align: left; }
    </style>
  </head>
  <body>
    <table>
      <tr>
        <td colspan="15" style="font-size:16px; font-weight:bold; background:#003366; color:#ffffff; padding:12px;">
          BLUHER SYS — REPORTE DE MOVIMIENTOS DE INVENTARIO
        </td>
      </tr>
      <tr>
        <td colspan="15" style="background:#f1f5f9; padding:8px; font-size:11px; border:1px solid #cbd5e1;">
          <strong>Rango:</strong> ${escapeHtml(fechaDesde)} al ${escapeHtml(fechaHasta)} &nbsp;|&nbsp;
          <strong>Tipo:</strong> ${escapeHtml(filtros.filtroTipo || 'TODOS')} &nbsp;|&nbsp;
          <strong>Estatus:</strong> ${escapeHtml(filtros.filtroEstatus || 'TODOS')} &nbsp;|&nbsp;
          <strong>Total Movimientos:</strong> ${filas.length} &nbsp;|&nbsp;
          <strong>Generado:</strong> ${escapeHtml(generacion)}
        </td>
      </tr>
      <tr>
        <td colspan="3" style="background:#ecfdf5; color:#047857; font-weight:bold; padding:8px; border:1px solid #a7f3d0;">Ingresos: ${kpi.ingresos} (${kpi.unidadesIngresos} uds)</td>
        <td colspan="3" style="background:#faf5ff; color:#7e22ce; font-weight:bold; padding:8px; border:1px solid #d8b4fe;">Envíos → Recepción: ${kpi.traspasosEnvRec}</td>
        <td colspan="3" style="background:#eef2ff; color:#4338ca; font-weight:bold; padding:8px; border:1px solid #c7d2fe;">Recepción → Envíos: ${kpi.traspasosRecEnv}</td>
        <td colspan="3" style="background:#fef2f2; color:#b91c1c; font-weight:bold; padding:8px; border:1px solid #fecaca;">Salidas/Daños: ${kpi.salidas} (${kpi.unidadesSalidas} uds)</td>
        <td colspan="3" style="background:#fffbeb; color:#b45309; font-weight:bold; padding:8px; border:1px solid #fde68a;">Pendientes: ${kpi.pendientes} | Incompletas: ${kpi.incompletas}</td>
      </tr>
      <tr><td colspan="15" style="height:8px;"></td></tr>
      <thead>
        <tr>
          <th>#</th>
          <th>Fecha / Hora</th>
          <th>Tipo / Dirección</th>
          <th>Origen</th>
          <th>Destino</th>
          <th>Estatus</th>
          <th>Motivo / Recepción</th>
          <th>Factura / Proveedor</th>
          <th>Detalle de Productos</th>
          <th>Total Uds</th>
          <th>Faltantes Factura</th>
          <th>Observación / Mensaje</th>
          <th>Registrado Por</th>
          <th>Aprobado / Editado</th>
          <th>Soportes (Drive)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="15" style="text-align:center; padding:16px; color:#64748b;">Sin movimientos en el rango seleccionado.</td></tr>'}
      </tbody>
    </table>
  </body>
  </html>`;
  }
  
  /**
   * Genera el HTML corporativo en formato de TARJETAS (cards) con productos apilados verticalmente,
   * listo para imprimir / guardar como PDF de los movimientos de inventario.
   */
  export function generarHtmlPdfMovimientos({
    movimientos = [],
    resumen = {},
    filtros = {},
    logoUrl = ''
  } = {}) {
    const filas = movimientos.map(prepararFilaMovimientoExport);
    const kpi = normalizarResumenMovs(resumen);
    const fechaDesde = filtros.fechaInicio || 'Inicio';
    const fechaHasta = filtros.fechaFin || 'Hoy';
    const generacion = formatFechaHora(Date.now());
    const totalUnidadesGlobal = filas.reduce((acc, f) => acc + (Number(f.totalUnidades) || 0), 0);
  
    const cardsHtml = filas
      .map((f, idx) => {
        const esCompletado = f.estatus === 'COMPLETADO';
        const statusBg = esCompletado ? '#dcfce7' : '#fef3c7';
        const statusText = esCompletado ? '#166534' : '#92400e';
  
        const productosHtml =
          f.productosLista.length > 0
            ? f.productosLista
                .map(
                  (prod) => `
                  <div class="prod-row">
                    <div class="prod-left">
                      <span class="prod-qty" style="background:${f.colorBg}; color:${f.colorText}; border:1px solid ${f.colorBorder}33;">${prod.qty}x</span>
                      <span class="prod-name">${escapeHtml(prod.nombre)}</span>
                    </div>
                    ${prod.presentacion ? `<span class="prod-pres">${escapeHtml(prod.presentacion)}</span>` : ''}
                  </div>`
                )
                .join('')
            : '<div class="prod-empty">Sin productos detallados.</div>';
  
        const faltantesHtml =
          f.faltantesLista.length > 0
            ? `
            <div class="faltantes-box">
              <div class="faltantes-title">⚠️ Faltantes Pendientes de Factura</div>
              ${f.faltantesLista
                .map(
                  (fal) => `
                  <div class="faltante-row">
                    <span><strong>Faltan ${fal.faltante}x</strong> ${escapeHtml(fal.nombre)}${fal.presentacion ? ` (${escapeHtml(fal.presentacion)})` : ''}</span>
                    <span class="faltante-ratio">Recibido ${fal.recibida} / ${fal.facturada}</span>
                  </div>`
                )
                .join('')}
            </div>`
            : '';
  
        const notaHtml =
          f.nota && f.nota !== '-'
            ? `
            <div class="nota-box">
              <span class="nota-label">Observación / Motivo:</span>
              <span>${escapeHtml(f.nota)}</span>
            </div>`
            : '';
  
        const soportesPartes = [];
        if (f.facturaUrl) soportesPartes.push('Factura adjunta');
        if (f.fotosCount > 0) soportesPartes.push(`${f.fotosCount} foto${f.fotosCount === 1 ? '' : 's'} de soporte`);
  
        return `
        <div class="mov-card" style="border-left: 5px solid ${f.colorBorder};">
          <div class="card-head" style="background:${f.colorBg};">
            <div class="card-head-left">
              <span class="card-num">#${idx + 1}</span>
              <span class="badge" style="background:#ffffff; color:${f.colorText}; border:1px solid ${f.colorBorder}55;">${escapeHtml(f.tipoEtiqueta)}</span>
              <span class="badge" style="background:${statusBg}; color:${statusText};">${esCompletado ? '✓ COMPLETADO' : '⏳ PENDIENTE'}</span>
              ${f.motivo !== '-' ? `<span class="badge badge-motivo">${escapeHtml(f.motivo)}</span>` : ''}
            </div>
            <div class="card-head-right">
              <span class="card-date">${escapeHtml(f.fecha)}</span>
              <span class="card-total-uds" style="background:${f.colorBorder};">Total: ${f.totalUnidades} uds</span>
            </div>
          </div>
  
          <div class="card-meta">
            <div class="meta-item">
              <span class="meta-label">Ruta / Almacenes</span>
              <span class="meta-val"><strong>De:</strong> ${escapeHtml(f.origenLabel)} &nbsp;→&nbsp; <strong>A:</strong> ${escapeHtml(f.destinoLabel)}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">Responsables</span>
              <span class="meta-val">
                Reg: <strong>${escapeHtml(f.creadoPor)}</strong>
                ${f.aprobadoPor !== '-' ? ` &nbsp;·&nbsp; Aprob/Edit: <strong>${escapeHtml(f.aprobadoPor)}</strong>` : ''}
              </span>
            </div>
            ${
              f.factura !== '-'
                ? `<div class="meta-item">
                     <span class="meta-label">Factura / Proveedor</span>
                     <span class="meta-val" style="color:#047857; font-weight:800;">${escapeHtml(f.factura)}</span>
                   </div>`
                : ''
            }
          </div>
  
          <div class="card-body">
            <div class="prod-header">
              <span>Detalle de Productos (${f.productosLista.length} ${f.productosLista.length === 1 ? 'artículo' : 'artículos'})</span>
              <span>Presentación</span>
            </div>
            <div class="prod-list">
              ${productosHtml}
            </div>
            ${faltantesHtml}
            ${notaHtml}
            ${
              soportesPartes.length > 0
                ? `<div class="soportes-line">📎 Respaldos guardados en Drive: ${escapeHtml(soportesPartes.join(' · '))}</div>`
                : ''
            }
          </div>
        </div>`;
      })
      .join('');
  
    return `<!DOCTYPE html>
  <html lang="es">
  <head>
    <meta charset="UTF-8" />
    <title>Movimientos de Inventario - Bluher (${escapeHtml(fechaDesde)} a ${escapeHtml(fechaHasta)})</title>
    <style>
      @page { size: portrait; margin: 11mm; }
      * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 0; padding: 14px; background: #ffffff; }
  
      .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #003366; padding-bottom: 10px; margin-bottom: 14px; }
      .header h1 { margin: 0; font-size: 18px; color: #003366; text-transform: uppercase; letter-spacing: 0.4px; }
      .header p { margin: 4px 0 0; font-size: 10.5px; color: #475569; font-weight: 600; }
      .logo { max-height: 44px; object-fit: contain; }
  
      .kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 16px; }
      .kpi { border-radius: 10px; padding: 8px 10px; border: 1px solid #e2e8f0; }
      .kpi-label { font-size: 8px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; }
      .kpi-val { font-size: 16px; font-weight: 900; margin-top: 2px; }
      .kpi-sub { font-size: 8.5px; font-weight: 700; margin-top: 2px; opacity: 0.85; }
  
      .cards-stack { display: flex; flex-direction: column; gap: 12px; }
  
      .mov-card { border: 1px solid #cbd5e1; border-radius: 12px; overflow: hidden; background: #ffffff; break-inside: avoid; page-break-inside: avoid; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06); }
      .card-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; padding: 9px 12px; border-bottom: 1px solid #e2e8f0; }
      .card-head-left { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
      .card-head-right { display: flex; align-items: center; gap: 8px; }
      .card-num { font-size: 11px; font-weight: 900; color: #475569; }
      .badge { display: inline-block; padding: 2px 7px; border-radius: 6px; font-size: 8.5px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.3px; }
      .badge-motivo { background: #ffffff; color: #475569; border: 1px solid #cbd5e1; }
      .card-date { font-size: 10px; font-weight: 700; color: #334155; }
      .card-total-uds { color: #ffffff; font-size: 10px; font-weight: 900; padding: 3px 9px; border-radius: 999px; }
  
      .card-meta { display: flex; flex-wrap: wrap; gap: 10px 20px; padding: 8px 12px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
      .meta-item { display: flex; flex-direction: column; gap: 1px; }
      .meta-label { font-size: 8px; font-weight: 800; text-transform: uppercase; color: #64748b; letter-spacing: 0.4px; }
      .meta-val { font-size: 10px; color: #1e293b; }
  
      .card-body { padding: 10px 12px; }
      .prod-header { display: flex; justify-content: space-between; font-size: 8.5px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.5px; color: #64748b; padding-bottom: 5px; border-bottom: 1px solid #e2e8f0; margin-bottom: 4px; }
      .prod-list { display: flex; flex-direction: column; }
      .prod-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 5px 4px; border-bottom: 1px dashed #e2e8f0; }
      .prod-row:last-child { border-bottom: none; }
      .prod-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
      .prod-qty { font-size: 10px; font-weight: 900; padding: 2px 7px; border-radius: 6px; min-width: 34px; text-align: center; flex-shrink: 0; }
      .prod-name { font-size: 11px; font-weight: 700; color: #0f172a; }
      .prod-pres { font-size: 9px; font-weight: 800; text-transform: uppercase; color: #475569; background: #f1f5f9; border: 1px solid #e2e8f0; padding: 2px 7px; border-radius: 5px; white-space: nowrap; flex-shrink: 0; }
      .prod-empty { font-size: 10px; color: #94a3b8; font-style: italic; padding: 6px 0; }
  
      .faltantes-box { margin-top: 8px; background: #fffbeb; border: 1px solid #fcd34d; border-radius: 8px; padding: 7px 10px; }
      .faltantes-title { font-size: 8.5px; font-weight: 900; text-transform: uppercase; color: #92400e; margin-bottom: 4px; }
      .faltante-row { display: flex; justify-content: space-between; font-size: 9.5px; color: #78350f; padding: 2px 0; }
      .faltante-ratio { font-weight: 800; color: #b45309; }
  
      .nota-box { margin-top: 8px; background: #f8fafc; border-left: 3px solid #f59e0b; border-radius: 0 6px 6px 0; padding: 6px 10px; font-size: 10px; color: #334155; }
      .nota-label { font-weight: 900; color: #b45309; margin-right: 4px; text-transform: uppercase; font-size: 8.5px; }
  
      .soportes-line { margin-top: 7px; font-size: 9px; font-weight: 700; color: #64748b; }
      .empty-state { text-align: center; padding: 30px; color: #64748b; border: 2px dashed #cbd5e1; border-radius: 12px; font-size: 12px; font-weight: 700; }
  
      .footer { margin-top: 18px; display: flex; justify-content: space-between; font-size: 9.5px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 10px; }
    </style>
  </head>
  <body>
    <div class="header">
      <div>
        <h1>Historial de Movimientos de Inventario</h1>
        <p>Período: ${escapeHtml(fechaDesde)} al ${escapeHtml(fechaHasta)} &nbsp;|&nbsp; Tipo: ${escapeHtml(filtros.filtroTipo || 'TODOS')} &nbsp;|&nbsp; Estatus: ${escapeHtml(filtros.filtroEstatus || 'TODOS')}${filtros.busqueda ? ` &nbsp;|&nbsp; Búsqueda: "${escapeHtml(filtros.busqueda)}"` : ''}</p>
      </div>
      ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" class="logo" alt="Bluher" />` : ''}
    </div>
  
    <div class="kpi-grid">
      <div class="kpi" style="background:#ecfdf5; border-color:#a7f3d0; color:#065f46;">
        <div class="kpi-label">Ingresos</div>
        <div class="kpi-val">${kpi.ingresos}</div>
        <div class="kpi-sub">+${kpi.unidadesIngresos} unidades</div>
      </div>
      <div class="kpi" style="background:#faf5ff; border-color:#d8b4fe; color:#6b21a8;">
        <div class="kpi-label">Envíos → Recepción</div>
        <div class="kpi-val">${kpi.traspasosEnvRec}</div>
        <div class="kpi-sub">Traspasos a tienda</div>
      </div>
      <div class="kpi" style="background:#eef2ff; border-color:#c7d2fe; color:#3730a3;">
        <div class="kpi-label">Recepción → Envíos</div>
        <div class="kpi-val">${kpi.traspasosRecEnv}</div>
        <div class="kpi-sub">Retornos / envíos</div>
      </div>
      <div class="kpi" style="background:#fef2f2; border-color:#fecaca; color:#991b1b;">
        <div class="kpi-label">Salidas / Daños</div>
        <div class="kpi-val">${kpi.salidas}</div>
        <div class="kpi-sub">-${kpi.unidadesSalidas} unidades</div>
      </div>
      <div class="kpi" style="background:#fffbeb; border-color:#fde68a; color:#92400e;">
        <div class="kpi-label">Pendientes / Faltantes</div>
        <div class="kpi-val">${kpi.pendientes + kpi.incompletas}</div>
        <div class="kpi-sub">${kpi.pendientes} pend. · ${kpi.incompletas} incomp.</div>
      </div>
    </div>
  
    <div class="cards-stack">
      ${cardsHtml || '<div class="empty-state">No hay movimientos registrados para los filtros seleccionados.</div>'}
    </div>
  
    <div class="footer">
      <div>Total registros exportados: <strong>${filas.length}</strong> &nbsp;|&nbsp; Total unidades movilizadas: <strong>${totalUnidadesGlobal}</strong></div>
      <div>Generado desde Bluher Sys el ${escapeHtml(generacion)}</div>
    </div>
  </body>
  </html>`;
  }
  
  /**
   * Genera el Excel (.xls) estilizado del Kardex diario de Stock / Cierre (Envíos o Recepción).
   * Cada fila esperada: { nom, pres, inicio, entradas, trasladosInDetalle?, trasladosOut, ventas, salidas, cierre }
   */
  export function generarHtmlExcelKardex({
    filas = [],
    almacen = 'envios',
    fecha = '',
    soloActividad = false
  } = {}) {
    const esEnvios = almacen === 'envios';
    const tituloAlmacen = esEnvios ? 'Almacén Envíos Nacionales' : 'Almacén Recepción (Tienda / Delivery)';
    const colEntradas = esEnvios ? 'Ingresos / Entradas (+)' : 'Desde Envíos (+)';
    const colTrasladoOut = esEnvios ? 'A Recepción (-)' : 'A Envíos (-)';
    const colVentas = esEnvios ? 'Ventas Nacional (-)' : 'Ventas Tienda/Del. (-)';
    const generacion = formatFechaHora(Date.now());
  
    const totales = filas.reduce(
      (acc, f) => ({
        inicio: acc.inicio + (Number(f.inicio) || 0),
        entradas: acc.entradas + (Number(f.entradas) || 0),
        trasladosOut: acc.trasladosOut + (Number(f.trasladosOut) || 0),
        ventas: acc.ventas + (Number(f.ventas) || 0),
        salidas: acc.salidas + (Number(f.salidas) || 0),
        cierre: acc.cierre + (Number(f.cierre) || 0)
      }),
      { inicio: 0, entradas: 0, trasladosOut: 0, ventas: 0, salidas: 0, cierre: 0 }
    );
  
    const rowsHtml = filas
      .map(
        (f, idx) => `
        <tr>
          <td style="text-align:center; border:1px solid #cbd5e1; padding:6px;">${idx + 1}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; font-weight:bold;">${escapeHtml(f.nom)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px;">${escapeHtml(f.pres)}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; text-align:center; color:#475569;">${Number(f.inicio) || 0}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; text-align:center; color:#047857; font-weight:bold;">${Number(f.entradas) || 0}${f.trasladosInDetalle ? ` (${escapeHtml(f.trasladosInDetalle)})` : ''}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; text-align:center; color:#b45309; font-weight:bold;">${Number(f.trasladosOut) || 0}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; text-align:center; color:#be123c; font-weight:bold;">${Number(f.ventas) || 0}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; text-align:center; color:#c2410c; font-weight:bold;">${Number(f.salidas) || 0}</td>
          <td style="border:1px solid #cbd5e1; padding:6px; text-align:center; background:${esEnvios ? '#e0f2fe' : '#f3e8ff'}; font-weight:bold;">${Number(f.cierre) || 0}</td>
        </tr>`
      )
      .join('');
  
    return `<!DOCTYPE html>
  <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
  <head>
    <meta charset="UTF-8" />
    <style>
      body { font-family: Arial, sans-serif; font-size: 11px; color: #0f172a; }
      table { border-collapse: collapse; width: 100%; }
      th { background: #0f172a; color: #ffffff; font-weight: bold; padding: 8px 6px; border: 1px solid #0f172a; text-align: center; }
    </style>
  </head>
  <body>
    <table>
      <tr>
        <td colspan="9" style="font-size:15px; font-weight:bold; background:${esEnvios ? '#003366' : '#581c87'}; color:#ffffff; padding:12px;">
          BLUHER SYS — REPORTE DE INVENTARIO Y MOVIMIENTOS (${escapeHtml(tituloAlmacen.toUpperCase())})
        </td>
      </tr>
      <tr>
        <td colspan="9" style="background:#f1f5f9; padding:8px; border:1px solid #cbd5e1;">
          <strong>Fecha:</strong> ${escapeHtml(fecha)} &nbsp;|&nbsp;
          <strong>Filtro:</strong> ${soloActividad ? 'Solo artículos con actividad' : 'Catálogo completo'} &nbsp;|&nbsp;
          <strong>Productos:</strong> ${filas.length} &nbsp;|&nbsp;
          <strong>Generado:</strong> ${escapeHtml(generacion)}
        </td>
      </tr>
      <thead>
        <tr>
          <th>#</th>
          <th style="text-align:left;">Producto</th>
          <th style="text-align:left;">Presentación</th>
          <th>Inicio Día</th>
          <th>${escapeHtml(colEntradas)}</th>
          <th>${escapeHtml(colTrasladoOut)}</th>
          <th>${escapeHtml(colVentas)}</th>
          <th>Daños / Salidas (-)</th>
          <th>Stock Final</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="9" style="text-align:center; padding:16px;">Sin registros para exportar.</td></tr>'}
        <tr style="background:#f8fafc; font-weight:bold;">
          <td colspan="3" style="border:1px solid #cbd5e1; padding:8px; text-align:right;">TOTALES:</td>
          <td style="border:1px solid #cbd5e1; padding:8px; text-align:center;">${totales.inicio}</td>
          <td style="border:1px solid #cbd5e1; padding:8px; text-align:center; color:#047857;">+${totales.entradas}</td>
          <td style="border:1px solid #cbd5e1; padding:8px; text-align:center; color:#b45309;">-${totales.trasladosOut}</td>
          <td style="border:1px solid #cbd5e1; padding:8px; text-align:center; color:#be123c;">-${totales.ventas}</td>
          <td style="border:1px solid #cbd5e1; padding:8px; text-align:center; color:#c2410c;">-${totales.salidas}</td>
          <td style="border:1px solid #cbd5e1; padding:8px; text-align:center; background:${esEnvios ? '#bae6fd' : '#e9d5ff'};">${totales.cierre}</td>
        </tr>
      </tbody>
    </table>
  </body>
  </html>`;
  }
  
  /**
   * Genera el HTML corporativo PDF del Kardex diario de Stock / Cierre (Envíos o Recepción).
   */
  export function generarHtmlPdfKardex({
    filas = [],
    almacen = 'envios',
    fecha = '',
    soloActividad = false,
    logoUrl = ''
  } = {}) {
    const esEnvios = almacen === 'envios';
    const tituloAlmacen = esEnvios ? 'Almacén Envíos Nacionales' : 'Almacén Recepción (Tienda / Delivery)';
    const accentColor = esEnvios ? '#003366' : '#6b21a8';
    const colEntradas = esEnvios ? 'Ingresos / Entradas (+)' : 'Desde Envíos (+)';
    const colTrasladoOut = esEnvios ? 'A Recepción (-)' : 'A Envíos (-)';
    const colVentas = esEnvios ? 'Ventas Nacional (-)' : 'Ventas Tienda/Del. (-)';
    const generacion = formatFechaHora(Date.now());
  
    const totales = filas.reduce(
      (acc, f) => ({
        inicio: acc.inicio + (Number(f.inicio) || 0),
        entradas: acc.entradas + (Number(f.entradas) || 0),
        trasladosOut: acc.trasladosOut + (Number(f.trasladosOut) || 0),
        ventas: acc.ventas + (Number(f.ventas) || 0),
        salidas: acc.salidas + (Number(f.salidas) || 0),
        cierre: acc.cierre + (Number(f.cierre) || 0)
      }),
      { inicio: 0, entradas: 0, trasladosOut: 0, ventas: 0, salidas: 0, cierre: 0 }
    );
  
    const rowsHtml = filas
      .map(
        (f, idx) => `
        <tr>
          <td style="text-align:center; color:#64748b;">${idx + 1}</td>
          <td>
            <strong>${escapeHtml(f.nom)}</strong><br/>
            <span style="font-size:9px; color:#64748b; text-transform:uppercase; font-weight:700;">${escapeHtml(f.pres)}</span>
          </td>
          <td style="text-align:center; color:#475569; font-weight:700;">${Number(f.inicio) || 0}</td>
          <td style="text-align:center; color:#047857; font-weight:800;">
            ${Number(f.entradas) > 0 ? `+${Number(f.entradas)}` : '-'}
            ${f.trasladosInDetalle ? `<div style="font-size:8px; color:#4338ca;">${escapeHtml(f.trasladosInDetalle)}</div>` : ''}
          </td>
          <td style="text-align:center; color:#b45309; font-weight:800;">${Number(f.trasladosOut) > 0 ? Number(f.trasladosOut) : '-'}</td>
          <td style="text-align:center; color:#be123c; font-weight:800;">${Number(f.ventas) > 0 ? Number(f.ventas) : '-'}</td>
          <td style="text-align:center; color:#c2410c; font-weight:800;">${Number(f.salidas) > 0 ? Number(f.salidas) : '-'}</td>
          <td style="text-align:center; font-weight:900; font-size:12px; background:${esEnvios ? '#f0f9ff' : '#faf5ff'}; color:${accentColor};">${Number(f.cierre) || 0}</td>
        </tr>`
      )
      .join('');
  
    return `<!DOCTYPE html>
  <html lang="es">
  <head>
    <meta charset="UTF-8" />
    <title>Inventario ${escapeHtml(tituloAlmacen)} - ${escapeHtml(fecha)}</title>
    <style>
      @page { size: portrait; margin: 12mm; }
      body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 0; padding: 18px; background: #fff; }
      .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid ${accentColor}; padding-bottom: 12px; margin-bottom: 14px; }
      .header h1 { margin: 0; font-size: 18px; color: ${accentColor}; text-transform: uppercase; }
      .header p { margin: 4px 0 0; font-size: 11px; color: #475569; font-weight: 600; }
      .logo { max-height: 44px; object-fit: contain; }
      .kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 14px; }
      .kpi { border-radius: 8px; padding: 8px 10px; border: 1px solid #e2e8f0; text-align: center; }
      .kpi-label { font-size: 8px; font-weight: 800; text-transform: uppercase; color: #475569; }
      .kpi-val { font-size: 16px; font-weight: 900; margin-top: 2px; }
      table { width: 100%; border-collapse: collapse; font-size: 10px; }
      thead { display: table-header-group; }
      tr { page-break-inside: avoid; }
      th { background: #0f172a; color: #fff; padding: 7px 6px; font-size: 9px; text-transform: uppercase; text-align: center; }
      td { border-bottom: 1px solid #e2e8f0; padding: 6px; }
      tbody tr:nth-child(even) { background: #f8fafc; }
      .footer { margin-top: 18px; display: flex; justify-content: space-between; font-size: 9px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 8px; }
    </style>
  </head>
  <body>
    <div class="header">
      <div>
        <h1>Control de Stock y Movimientos — ${escapeHtml(tituloAlmacen)}</h1>
        <p>Fecha: ${escapeHtml(fecha)} &nbsp;|&nbsp; ${soloActividad ? 'Solo artículos con actividad' : 'Catálogo completo'} &nbsp;|&nbsp; ${filas.length} productos</p>
      </div>
      ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" class="logo" alt="Bluher" />` : ''}
    </div>
  
    <div class="kpi-grid">
      <div class="kpi" style="background:#ecfdf5; border-color:#a7f3d0;">
        <div class="kpi-label">${escapeHtml(colEntradas)}</div>
        <div class="kpi-val" style="color:#047857;">+${totales.entradas}</div>
      </div>
      <div class="kpi" style="background:#fffbeb; border-color:#fde68a;">
        <div class="kpi-label">${escapeHtml(colTrasladoOut)}</div>
        <div class="kpi-val" style="color:#b45309;">-${totales.trasladosOut}</div>
      </div>
      <div class="kpi" style="background:#fff1f2; border-color:#fecdd3;">
        <div class="kpi-label">${escapeHtml(colVentas)}</div>
        <div class="kpi-val" style="color:#be123c;">-${totales.ventas}</div>
      </div>
      <div class="kpi" style="background:#fff7ed; border-color:#fed7aa;">
        <div class="kpi-label">Daños / Salidas</div>
        <div class="kpi-val" style="color:#c2410c;">-${totales.salidas}</div>
      </div>
      <div class="kpi" style="background:${esEnvios ? '#f0f9ff' : '#faf5ff'}; border-color:${esEnvios ? '#bae6fd' : '#e9d5ff'};">
        <div class="kpi-label">Stock Final Total</div>
        <div class="kpi-val" style="color:${accentColor};">${totales.cierre}</div>
      </div>
    </div>
  
    <table>
      <thead>
        <tr>
          <th style="width:4%;">#</th>
          <th style="width:32%; text-align:left;">Producto</th>
          <th style="width:10%;">Inicio</th>
          <th style="width:12%;">${escapeHtml(colEntradas)}</th>
          <th style="width:10%;">${escapeHtml(colTrasladoOut)}</th>
          <th style="width:10%;">${escapeHtml(colVentas)}</th>
          <th style="width:10%;">Salidas (-)</th>
          <th style="width:12%;">Stock Final</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="8" style="text-align:center; padding:20px; color:#64748b;">No hay artículos para mostrar con el filtro seleccionado.</td></tr>'}
      </tbody>
    </table>
  
    <div class="footer">
      <div>Total unidades en stock final: <strong>${totales.cierre}</strong></div>
      <div>Generado desde Bluher Sys el ${escapeHtml(generacion)}</div>
    </div>
  </body>
  </html>`;
  }
  