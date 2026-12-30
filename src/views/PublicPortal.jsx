import React, { useState, useMemo } from 'react';
import { ShoppingCart, ArrowLeft, Sun, Moon, Store, CheckCircle, Package, Trash2, Loader2, UploadCloud, Search, Percent, Image as ImageIcon, X, Copy, Eye } from 'lucide-react';
import { collection, addDoc } from 'firebase/firestore';
import { BRAND_LOGO } from '../config/constants';
import { URL_GOOGLE_SCRIPT } from '../config/firebase'; 
import { compressImage } from '../utils/image';
import { Input, InputDark } from '../components/ui';

export default function PublicPortal({ catalogo, stock, config, db, appId, dialogs, onBack, darkMode, setDarkMode }) {
  const [carrito, setCarrito] = useState({});
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [showPaymentInfo, setShowPaymentInfo] = useState(false);
  const [previewImage, setPreviewImage] = useState(null); // NUEVO ESTADO PARA EL VISOR DE IMÁGENES

  const getDirectUrl = (url) => {
    if (!url) return null;
    let id = null;
    if (url.includes('/d/')) {
      const match = url.match(/\/d\/(.+?)\//);
      if (match && match[1]) id = match[1];
    } else if (url.includes('id=')) {
      const match = url.match(/[?&]id=([^&]+)/);
      if (match && match[1]) id = match[1];
    }
    if (id) {
      return `https://drive.google.com/thumbnail?id=${id}&sz=w1000`;
    }
    return url;
  };

  const [form, setForm] = useState({
    nombre: '', cedula: '', telefono: '', agencia: '', direccion: '', referencia: '', comprobanteUrl: '', metodoPago: 'pago_movil'
  });

  const tasa = parseFloat(config?.tasaDia) || 1;

  const hoyTimestamp = new Date().getTime();
  const isGlobalDiscountActive = config?.descuentoGlobalActivo &&
     config?.descuentoGlobalPorcentaje > 0 &&
     config?.descuentoGlobalInicio && config?.descuentoGlobalFin &&
     hoyTimestamp >= new Date(config.descuentoGlobalInicio + 'T00:00:00').getTime() &&
     hoyTimestamp <= new Date(config.descuentoGlobalFin + 'T23:59:59').getTime();

  const globalDiscountPercent = isGlobalDiscountActive ? parseFloat(config.descuentoGlobalPorcentaje) : 0;

  const updateQty = (key, delta) => {
    setCarrito(prev => {
      const actual = prev[key] || 0;
      const nuevo = Math.max(0, actual + delta);
      
      if (delta > 0) {
         const maxDisp = typeof stock[key] === 'object' ? stock[key].envios : (stock[key] || 0);
         if (nuevo > maxDisp) {
            dialogs.alert(`Solo tenemos ${maxDisp} unidades disponibles de este producto.`, "Stock Límite");
            return prev;
         }

         const boosterKeys = ["Booster de Hidratacion|Unidad", "Booster de Reparacion|Unidad", "Booster de Nutricion|Unidad", "Booster Profesional|Unidad"];
         const isBooster = boosterKeys.includes(key);
         const isConcentrado = key === "Concentrado|Unidad";

         if (isBooster || isConcentrado) {
            let currentNeeded = prev["Concentrado|Unidad"] || 0;
            boosterKeys.forEach(bk => { currentNeeded += (prev[bk] || 0); });
            
            const dispConcentrado = typeof stock["Concentrado|Unidad"] === 'object' ? stock["Concentrado|Unidad"].envios : (stock["Concentrado|Unidad"] || 0);
            
            if (currentNeeded + delta > dispConcentrado) {
              dialogs.alert(`No puedes agregar más. Solo quedan ${dispConcentrado} Concentrados en stock (se requiere 1 Concentrado por cada Booster añadido).`, "Stock de Concentrado Límite");
              return prev;
            }
         }
      }

      if (nuevo === 0) {
        const copia = { ...prev };
        delete copia[key];
        return copia;
      }
      return { ...prev, [key]: nuevo };
    });
  };

  const catalogFiltered = useMemo(() => {
    return catalogo
      .filter(c => c.categoria !== 'Complementos Automáticos')
      .map(cat => {
         const productosBusqueda = cat.productos.filter(prod => 
           prod.nombre.toLowerCase().includes(searchTerm.toLowerCase())
         );
         return { ...cat, productos: productosBusqueda };
      })
      .filter(cat => {
         const matchesCategory = selectedCategory === 'Todos' || cat.categoria === selectedCategory;
         const hasProducts = cat.productos.length > 0;
         return matchesCategory && hasProducts;
      });
  }, [catalogo, searchTerm, selectedCategory]);

  const categoriasDisponibles = useMemo(() => {
    return ['Todos', ...catalogo.filter(c => c.categoria !== 'Complementos Automáticos').map(c => c.categoria)];
  }, [catalogo]);

  const { totalItems, subtotalUsdOriginal, subtotalUsd } = useMemo(() => {
    let items = 0;
    let usd = 0;
    Object.entries(carrito).forEach(([key, qty]) => {
      items += qty;
      const [nombre, pres] = key.split('|');
      catalogo.forEach(c => c.productos.forEach(p => {
        if (p.nombre === nombre) {
          const idx = p.presentaciones.indexOf(pres);
          if (idx >= 0 && p.precios && p.precios[idx] !== undefined) usd += (p.precios[idx] * qty);
        }
      }));
    });
    
    const discountedUsd = usd * (1 - globalDiscountPercent / 100);
    return { totalItems: items, subtotalUsdOriginal: usd, subtotalUsd: discountedUsd };
  }, [carrito, catalogo, globalDiscountPercent]);

  const totalVes = subtotalUsd * tasa;

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!URL_GOOGLE_SCRIPT) return dialogs.alert("El sistema de subida no está configurado.");

    setSubiendoFoto(true);
    try {
      const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const ext = mimeType === 'image/png' ? 'png' : 'jpg';
      
      const base64Data = await compressImage(file, 800, 0.7);
      
      const response = await fetch(URL_GOOGLE_SCRIPT, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ 
           tokenSecreto: import.meta.env.VITE_UPLOAD_TOKEN,
           fileName: `ComprobanteWeb_${Date.now()}.${ext}`, 
           mimeType: mimeType, 
           data: base64Data 
        })
      });
      const result = await response.json();
      if (result.url) setForm({ ...form, comprobanteUrl: result.url });
      setSubiendoFoto(false);
    } catch (error) {
      console.error(error);
      dialogs.alert("Error subiendo el comprobante.", "Fallo de Red");
      setSubiendoFoto(false);
    }
  };

  const limpiarTexto = (str) => str ? str.replace(/[<>]/g, "") : "";

  const copiarDatosPago = () => {
    const textoPago = "Banco: Banesco 0134\nTeléfono: 04241138092\nCédula: 19603402";
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(textoPago)
        .then(() => dialogs.alert("Los datos bancarios han sido copiados al portapapeles.", "¡Copiado!"))
        .catch(() => dialogs.alert("No se pudo copiar automáticamente.", "Error"));
    } else {
       dialogs.alert("Datos:\n" + textoPago, "Copia manual");
    }
  };

  const confirmarPedido = async (e) => {
    e.preventDefault();
    if (totalItems === 0) return dialogs.alert("Tu carrito está vacío.");
    if (!form.nombre || !form.cedula || !form.telefono || !form.agencia || !form.direccion) {
      return dialogs.alert("Por favor, llena todos los datos obligatorios de envío.");
    }
    if (!form.referencia || !form.comprobanteUrl) {
      return dialogs.alert(form.metodoPago === 'zelle' 
        ? "El correo del titular y la captura del comprobante Zelle son obligatorias."
        : "La referencia bancaria y la captura del comprobante son obligatorias para procesar el pedido.");
    }

    setEnviando(true);
    try {
      const lineas = [];
      const boosterKeys = ["Booster de Hidratacion|Unidad", "Booster de Reparacion|Unidad", "Booster de Nutricion|Unidad", "Booster Profesional|Unidad"];
      let finalCarrito = { ...carrito };
      let countBoosters = 0;

      Object.entries(finalCarrito).forEach(([key, qty]) => {
        if (boosterKeys.includes(key)) countBoosters += qty;
        lineas.push(`- ${qty}x ${key.replace('|', ' ')}`);
      });

      if (countBoosters > 0) {
         finalCarrito["Concentrado|Unidad"] = (finalCarrito["Concentrado|Unidad"] || 0) + countBoosters;
         const yaTieneConcentrado = lineas.some(l => l.includes("Concentrado"));
         if (!yaTieneConcentrado) lineas.push(`- ${countBoosters}x Concentrado (Unidad) [Auto]`);
      }

      const productosString = lineas.join('\n');
      const isZelle = form.metodoPago === 'zelle';

      const nuevoPedido = {
        clienteNombre: limpiarTexto(form.nombre),
        clienteCedula: limpiarTexto(form.cedula),
        clienteTelefono: limpiarTexto(form.telefono),
        direccion: limpiarTexto(form.direccion),
        courier: form.agencia,
        esMercadoLibre: false,
        esRegalo: false,
        asesora: 'Portal Web',
        moneda: isZelle ? 'ZELLE' : 'VES', 
        monto: subtotalUsd,
        montoUsd: subtotalUsd,
        montoVes: isZelle ? 0 : totalVes,
        tasaAplicada: tasa,
        referencia: form.referencia,
        linkComprobantePago: form.comprobanteUrl,
        productos: productosString,
        carritoObj: finalCarrito,
        status: 'Por Pagar / Cotización',
        esPublico: true,
        auditado: false,
        fechaCreacion: Date.now(),
        descuentoGlobalAplicado: globalDiscountPercent 
      };

      await addDoc(collection(db, 'artifacts', appId, 'public', 'data', 'pedidos'), nuevoPedido);
      
      dialogs.alert("¡Tu pedido y pago han sido enviados con éxito! Nuestro equipo lo procesará en breve.", "¡Gracias por tu compra!");
      setCarrito({});
      setIsCartOpen(false);
      setForm({ nombre: '', cedula: '', telefono: '', agencia: '', direccion: '', referencia: '', comprobanteUrl: '', metodoPago: 'pago_movil' });
      
    } catch (error) {
      console.error(error);
      dialogs.alert("Error al procesar tu pedido. Intenta nuevamente.", "Error");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FF] dark:bg-[#031427] transition-colors text-[#0B1C30] dark:text-[#D3E4FE] pb-20">
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#0B1C30]/95 backdrop-blur-sm border-b border-[#C3C6D1]/70 dark:border-[#1B2B3F] px-4 py-3 flex justify-between items-center shadow-card">
        <button type="button" onClick={onBack} className="p-2 text-[#43474F] dark:text-slate-300 hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] rounded-lg transition-colors">
          <ArrowLeft size={20} />
        </button>
        <img src={BRAND_LOGO} alt="Bluher" className="h-8 object-contain logo-bluher" />
        <div className="flex gap-2">
          <button type="button" onClick={() => setDarkMode(!darkMode)} className="p-2 text-[#003366] dark:text-[#93CCFF] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] rounded-lg transition-colors">
            {darkMode ? <Sun size={18}/> : <Moon size={18}/>}
          </button>
          <button type="button" onClick={() => setIsCartOpen(true)} className="p-2 text-[#003366] dark:text-[#93CCFF] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] rounded-lg relative transition-colors">
            <ShoppingCart size={20}/>
            {totalItems > 0 && <span className="absolute -top-0.5 -right-0.5 bg-[#BF0715] text-white font-mono tabular-nums text-[10px] font-bold w-4 h-4 flex items-center justify-center rounded-full">{totalItems}</span>}
          </button>
        </div>
      </header>

      {isGlobalDiscountActive && (
         <div className="bg-[#006398] text-white text-center py-2 px-4 font-semibold text-xs sm:text-sm">
            ¡APROVECHA EL {globalDiscountPercent}% DE DESCUENTO EN TODA LA TIENDA HASTA EL {config.descuentoGlobalFin}!
         </div>
      )}

      <div className="bg-[#003366] dark:bg-[#0B1C30] text-white py-10 px-4 text-center border-b border-sky-700/40">
        <Store size={38} className="mx-auto mb-3 text-sky-300" />
        <h1 className="font-display text-2xl md:text-3xl font-bold mb-1.5 tracking-tight">Tienda Oficial Bluher</h1>
        <p className="text-sky-200 text-sm font-medium max-w-lg mx-auto">Selecciona tus productos profesionales · Tasa de cálculo hoy: <b className="font-mono tabular-nums text-white">Bs. {tasa}</b></p>
      </div>

      <div className="max-w-6xl mx-auto px-4 mt-6">
        <div className="bg-white dark:bg-[#102034] p-4 md:p-5 rounded-xl shadow-card border border-[#C3C6D1]/75 dark:border-[#26364A] transition-colors">
          <div className="relative mb-4">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
              <Search size={18} />
            </div>
            <input 
              type="text" 
              placeholder="¿Qué producto estás buscando hoy?" 
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-lg bg-[#F8F9FF] dark:bg-[#0B1C30] border border-[#C3C6D1] dark:border-[#26364A] focus:border-[#006398] dark:focus:border-[#93CCFF] outline-none text-[#0B1C30] dark:text-white text-sm font-medium transition-colors"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {categoriasDisponibles.map(cat => (
              <button 
                type="button"
                key={cat} 
                onClick={() => setSelectedCategory(cat)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${selectedCategory === cat ? 'bg-[#001E40] dark:bg-[#006398] text-white shadow-sm' : 'bg-[#EFF4FF] dark:bg-[#0B1C30] text-[#43474F] dark:text-slate-300 hover:bg-[#DCE9FF] dark:hover:bg-[#1B2B3F]'}`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      </div>

      <main className="max-w-6xl mx-auto p-4 mt-4">
        {catalogFiltered.length === 0 ? (
          <div className="text-center py-20 px-4 bg-white dark:bg-slate-800 rounded-3xl border border-dashed border-slate-300 dark:border-slate-700 mt-8">
             <Search size={48} className="mx-auto mb-4 text-slate-300 dark:text-slate-600" />
             <h3 className="text-xl font-black text-slate-700 dark:text-slate-300 mb-2">No encontramos resultados</h3>
             <p className="text-slate-500 dark:text-slate-400">Intenta buscar con otras palabras o selecciona otra categoría.</p>
             <button onClick={() => {setSearchTerm(''); setSelectedCategory('Todos');}} className="mt-6 text-sky-600 font-bold underline hover:text-sky-800">Limpiar búsqueda</button>
          </div>
        ) : (
          catalogFiltered.map((cat) => (
            <div key={cat.categoria} className="mb-12 animate-in fade-in">
              <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 mb-6 border-b-2 border-sky-100 dark:border-slate-800 pb-2 uppercase tracking-widest">{cat.categoria}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {cat.productos.map(prod => (
                  <div key={prod.nombre} className="bg-white dark:bg-slate-800 rounded-3xl p-6 shadow-sm border border-slate-100 dark:border-slate-700 hover:shadow-lg transition-all hover:-translate-y-1 flex flex-col">
                    <h3 className="font-black text-lg mb-4 leading-tight border-b dark:border-slate-700 pb-3">{prod.nombre}</h3>
                    
                    <div className="space-y-4">
                      {prod.presentaciones.map((pres, i) => {
                        const key = `${prod.nombre}|${pres}`;
                        const qty = carrito[key] || 0;
                        const disp = typeof stock[key] === 'object' ? stock[key].envios : (stock[key] || 0);
                        
                        const originalPrice = prod.precios && prod.precios[i] !== undefined ? prod.precios[i] : 0;
                        const discountedPrice = originalPrice * (1 - globalDiscountPercent / 100);

                        const rawUrl = (prod.imagenes && prod.imagenes[i]) ? prod.imagenes[i] : (i === 0 && prod.imagen ? prod.imagen : null);
                        const imgUrl = getDirectUrl(rawUrl);

                        return (
                          <div key={pres} className="flex flex-col gap-3 bg-slate-50 dark:bg-slate-900/50 p-4 rounded-2xl border dark:border-slate-700 transition-colors">
                            <div className="flex gap-4 items-center">
                               {/* SECCIÓN DE LA IMAGEN CON EL HOVER/OJITO */}
                               {imgUrl ? (
                                  <div className="relative group w-16 h-16 rounded-xl overflow-hidden shadow-sm shrink-0 border border-slate-200 dark:border-slate-600 bg-white cursor-pointer" onClick={() => setPreviewImage(imgUrl)}>
                                     <img src={imgUrl} alt={pres} className="w-full h-full object-cover transition-transform group-hover:scale-110" />
                                     <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                        <Eye className="text-white drop-shadow-md" size={20} />
                                     </div>
                                  </div>
                               ) : (
                                  <div className="w-16 h-16 rounded-xl bg-slate-200 dark:bg-slate-800 flex items-center justify-center shrink-0 border border-slate-300 dark:border-slate-700">
                                     <ImageIcon className="text-slate-400" size={24}/>
                                  </div>
                               )}
                               
                               <div className="flex-1">
                                 <div className="text-xs font-bold text-slate-500 uppercase tracking-widest">{pres}</div>
                                 {isGlobalDiscountActive ? (
                                   <div className="flex items-baseline gap-2 mt-1">
                                     <span className="font-black text-pink-600 dark:text-pink-400 text-xl leading-none">${discountedPrice.toFixed(2)}</span>
                                     <span className="text-xs font-bold text-slate-400 line-through">${originalPrice}</span>
                                   </div>
                                 ) : (
                                   <div className="font-black text-emerald-600 dark:text-emerald-400 text-xl leading-none mt-1">${originalPrice}</div>
                                 )}
                               </div>
                            </div>
                            
                            <div className="flex justify-between items-center border-t border-slate-200 dark:border-slate-800 pt-3">
                              {disp > 0 ? (
                                <span className="text-[10px] font-black text-emerald-600 bg-emerald-100 px-2 py-1 rounded uppercase tracking-wider">Disp: {disp}</span>
                              ) : (
                                <span className="text-[10px] font-black text-red-500 bg-red-50 px-2 py-1 rounded uppercase tracking-wider">Agotado</span>
                              )}

                              {disp > 0 && (
                                <div className="flex items-center gap-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-1 shadow-sm">
                                  <button onClick={() => updateQty(key, -1)} className="w-8 h-8 flex items-center justify-center font-black text-slate-400 hover:text-slate-800 dark:hover:text-white transition-colors">-</button>
                                  <span className="w-6 text-center font-black text-base">{qty}</span>
                                  <button onClick={() => updateQty(key, 1)} className="w-8 h-8 flex items-center justify-center font-black text-sky-600 hover:text-sky-800 dark:hover:text-sky-300 transition-colors">+</button>
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </main>

      {/* CARRITO Y MODALES EXISTENTES */}
      {isCartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity" onClick={() => setIsCartOpen(false)}></div>
          <div className="relative w-full max-w-md bg-white dark:bg-slate-900 h-full shadow-2xl flex flex-col animate-in slide-in-from-right">
            <div className="p-6 border-b dark:border-slate-800 flex justify-between items-center bg-white dark:bg-slate-900">
              <h2 className="text-2xl font-black flex items-center gap-2"><ShoppingCart className="text-sky-600"/> Tu Carrito</h2>
              <button onClick={() => setIsCartOpen(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-white"><ArrowLeft size={24}/></button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 bg-slate-50 dark:bg-slate-950">
              {totalItems === 0 ? (
                <div className="text-center text-slate-400 mt-20 flex flex-col items-center">
                  <ShoppingCart size={48} className="mb-4 opacity-20" />
                  <p className="font-bold">Tu carrito está vacío.</p>
                  <button onClick={() => setIsCartOpen(false)} className="mt-6 text-sky-600 font-bold underline">Volver a la tienda</button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
                    <h3 className="text-xs font-black uppercase text-slate-400 mb-3 border-b dark:border-slate-700 pb-2">Resumen de Productos</h3>
                    {Object.entries(carrito).map(([key, qty]) => (
                      <div key={key} className="flex justify-between items-center mb-3 last:mb-0">
                        <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          <span className="text-sky-600 mr-2">{qty}x</span>{key.replace('|', ' - ')}
                        </div>
                        <button onClick={() => updateQty(key, -qty)} className="text-red-400 hover:text-red-600 p-1 transition-colors"><Trash2 size={16}/></button>
                      </div>
                    ))}
                  </div>

                  <form id="checkout-form" onSubmit={confirmarPedido} className="bg-white dark:bg-slate-800 p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 space-y-4">
                     <h3 className="text-xs font-black uppercase text-slate-400 mb-2 border-b dark:border-slate-700 pb-2">Tus Datos de Envío</h3>
                     {darkMode ? (
                       <>
                         <InputDark label="Nombre y Apellido" value={form.nombre} onChange={e=>setForm({...form, nombre: e.target.value})} required/>
                         <InputDark label="Cédula o RIF" value={form.cedula} onChange={e=>setForm({...form, cedula: e.target.value})} required placeholder="Ej: V-12345678"/>
                         <InputDark label="Teléfono" value={form.telefono} onChange={e=>setForm({...form, telefono: e.target.value})} required placeholder="Ej: 0414..."/>
                         
                         <div className="flex flex-col">
                           <label className="text-[10px] font-black uppercase text-slate-300 mb-1.5 ml-2">Agencia de Envío</label>
                           <select value={form.agencia} onChange={e=>setForm({...form, agencia: e.target.value})} required className={`p-3.5 border-2 bg-slate-800 rounded-2xl focus:border-sky-400 outline-none font-bold transition-all text-sm ${!form.agencia ? 'border-amber-500 text-slate-400' : 'border-slate-700 text-white'}`}>
                             <option value="" disabled>Seleccionar agencia...</option>
                             <option value="ZOOM">ZOOM</option>
                             <option value="MRW">MRW</option>
                             <option value="Tealca">Tealca</option>
                             <option value="Domesa">Domesa</option>
                           </select>
                         </div>

                         <div className="flex flex-col">
                           <label className="text-[10px] font-black uppercase text-slate-300 mb-1.5 ml-2">Dirección Agencia</label>
                           <textarea value={form.direccion} onChange={e=>setForm({...form, direccion: e.target.value})} required rows="2" placeholder="Estado, Ciudad y nombre de la agencia" className="p-3.5 border-2 border-slate-700 bg-slate-800 text-white rounded-2xl focus:border-sky-400 outline-none font-bold transition-all text-sm"></textarea>
                         </div>
                       </>
                     ) : (
                       <>
                         <Input label="Nombre y Apellido" value={form.nombre} onChange={e=>setForm({...form, nombre: e.target.value})} required/>
                         <Input label="Cédula o RIF" value={form.cedula} onChange={e=>setForm({...form, cedula: e.target.value})} required placeholder="Ej: V-12345678"/>
                         <Input label="Teléfono" value={form.telefono} onChange={e=>setForm({...form, telefono: e.target.value})} required placeholder="Ej: 0414..."/>
                         
                         <div className="flex flex-col">
                           <label className="text-[10px] font-black uppercase text-slate-500 mb-1.5 ml-2">Agencia de Envío</label>
                           <select value={form.agencia} onChange={e=>setForm({...form, agencia: e.target.value})} required className={`p-3.5 border-2 rounded-2xl focus:border-sky-500 outline-none font-bold transition-all text-sm bg-slate-50 ${!form.agencia ? 'border-amber-400 text-slate-400' : 'border-slate-100 text-slate-700'}`}>
                             <option value="" disabled>Seleccionar agencia...</option>
                             <option value="ZOOM">ZOOM</option>
                             <option value="MRW">MRW</option>
                             <option value="Tealca">Tealca</option>
                             <option value="Domesa">Domesa</option>
                           </select>
                         </div>

                         <div className="flex flex-col">
                           <label className="text-[10px] font-black uppercase text-slate-500 mb-1.5 ml-2">Dirección Agencia</label>
                           <textarea value={form.direccion} onChange={e=>setForm({...form, direccion: e.target.value})} required rows="2" placeholder="Estado, Ciudad y nombre de la agencia" className="p-3.5 border-2 border-slate-100 rounded-2xl focus:border-sky-500 outline-none font-bold transition-all text-sm bg-slate-50 text-slate-700"></textarea>
                         </div>
                       </>
                     )}

                     <h3 className="text-xs font-black uppercase text-slate-400 mt-6 mb-2 border-b dark:border-slate-700 pb-2">Información de Pago (Obligatorio)</h3>
                     
                     <div className="flex flex-col sm:flex-row gap-3 mb-4 mt-2">
                       <label className={`flex-1 flex items-center justify-center text-center gap-2 p-3 border-2 rounded-xl cursor-pointer font-bold text-sm transition-colors ${form.metodoPago === 'pago_movil' ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:border-sky-500 dark:text-sky-400' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}>
                         <input type="radio" name="metodoPago" value="pago_movil" checked={form.metodoPago === 'pago_movil'} onChange={e=>setForm({...form, metodoPago: e.target.value, referencia: ''})} className="hidden"/>
                         Pago Móvil / Transf.
                       </label>
                       <label className={`flex-1 flex items-center justify-center gap-2 p-3 border-2 rounded-xl cursor-pointer font-bold text-sm transition-colors ${form.metodoPago === 'zelle' ? 'border-purple-500 bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:border-purple-500 dark:text-purple-400' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}>
                         <input type="radio" name="metodoPago" value="zelle" checked={form.metodoPago === 'zelle'} onChange={e=>setForm({...form, metodoPago: e.target.value, referencia: ''})} className="hidden"/>
                         Zelle
                       </label>
                     </div>

                     {form.metodoPago === 'pago_movil' ? (
                       <button type="button" onClick={() => setShowPaymentInfo(true)} className="w-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:hover:bg-indigo-900/50 dark:text-indigo-400 py-3 rounded-xl font-bold text-xs transition-colors mb-4 flex items-center justify-center gap-2 border border-indigo-200 dark:border-indigo-800">
                          <CheckCircle size={16} /> Ver Datos para Pago Móvil / Transferencia
                       </button>
                     ) : (
                       <div className="bg-purple-50 dark:bg-purple-900/20 p-5 rounded-xl border border-purple-200 dark:border-purple-800/50 mb-4">
                          <div className="text-sm font-bold text-purple-800 dark:text-purple-300 mb-1">Nombre: <span className="font-black">Desiree Duque</span></div>
                          <div className="text-sm font-bold text-purple-800 dark:text-purple-300 mb-3">Correo: <span className="font-black select-all">mianunovero25@gmail.com</span></div>
                          <div className="text-[10px] text-purple-600 dark:text-purple-400 font-bold uppercase tracking-widest leading-relaxed">
                             ⚠️ IMPORTANTE: La validación puede demorar hasta 24H.<br/>
                             Por favor subir el comprobante abajo.
                          </div>
                       </div>
                     )}

                     {darkMode ? (
                       <InputDark 
                         label={form.metodoPago === 'zelle' ? "Correo o Número (Titular Zelle)" : "Referencia Bancaria"} 
                         value={form.referencia} 
                         onChange={e=>setForm({...form, referencia: e.target.value})} 
                         required 
                         placeholder={form.metodoPago === 'zelle' ? "Ej: pedro@gmail.com" : "Ej: 1234 Banesco"}
                       /> 
                     ) : (
                       <Input 
                         label={form.metodoPago === 'zelle' ? "Correo o Número (Titular Zelle)" : "Referencia Bancaria"} 
                         value={form.referencia} 
                         onChange={e=>setForm({...form, referencia: e.target.value})} 
                         required 
                         placeholder={form.metodoPago === 'zelle' ? "Ej: pedro@gmail.com" : "Ej: 1234 Banesco"}
                       />
                     )}
                     
                     <div className="mt-2">
                        <label className={`flex items-center justify-center gap-2 w-full p-4 border-2 border-dashed rounded-xl cursor-pointer transition-colors font-bold text-sm ${form.comprobanteUrl ? 'border-emerald-500 text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20' : 'border-slate-300 dark:border-slate-600 text-slate-500 hover:border-sky-500 hover:text-sky-600'}`}>
                          {subiendoFoto ? <Loader2 size={20} className="animate-spin"/> : (form.comprobanteUrl ? <CheckCircle size={20}/> : <UploadCloud size={20}/>)}
                          {form.comprobanteUrl ? 'Comprobante Cargado' : 'Subir Capture de Pantalla'}
                          <input type="file" accept="image/*" className="hidden" onChange={handleFileUpload} disabled={subiendoFoto}/>
                        </label>
                     </div>
                  </form>
                </div>
              )}
            </div>

            <div className="p-6 bg-white dark:bg-slate-900 border-t dark:border-slate-800">
               {isGlobalDiscountActive && (
                 <div className="flex justify-between items-center mb-1 text-slate-400">
                   <span className="text-xs font-bold">Subtotal Original</span>
                   <span className="text-sm font-bold line-through">${subtotalUsdOriginal.toFixed(2)}</span>
                 </div>
               )}
               <div className="flex justify-between items-center mb-2">
                 <span className="text-slate-500 dark:text-slate-400 font-bold uppercase text-xs tracking-widest">Total a Pagar</span>
                 <div className="flex items-center gap-2">
                   {isGlobalDiscountActive && <span className="bg-pink-100 text-pink-700 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest border border-pink-200">-{globalDiscountPercent}%</span>}
                   <span className="text-3xl font-black text-slate-800 dark:text-white">${subtotalUsd.toFixed(2)}</span>
                 </div>
               </div>
               
               <div className="text-right text-sm font-bold text-emerald-600 dark:text-emerald-400 mb-6 h-5">
                 {form.metodoPago === 'pago_movil' && `Equivale a: Bs. ${totalVes.toFixed(2)}`}
               </div>
               
               <button form="checkout-form" type="submit" disabled={totalItems === 0 || enviando || subiendoFoto} className="w-full bg-[#003366] dark:bg-sky-600 hover:bg-[#002244] dark:hover:bg-sky-500 disabled:bg-slate-400 dark:disabled:bg-slate-700 text-white font-black py-4 rounded-2xl shadow-xl flex items-center justify-center gap-2 uppercase tracking-widest transition-all hover:-translate-y-1 disabled:opacity-50 disabled:hover:translate-y-0">
                 {enviando ? <><Loader2 className="animate-spin"/> Procesando...</> : 'Enviar Pedido y Comprobante'}
               </button>
            </div>
          </div>
        </div>
      )}

      {showPaymentInfo && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4 animate-in fade-in">
           <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-sm overflow-hidden shadow-2xl animate-in zoom-in-95 border border-slate-200 dark:border-slate-700">
              <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center bg-slate-50 dark:bg-slate-900/50">
                 <h3 className="text-lg font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">Datos para el Pago</h3>
                 <button onClick={() => setShowPaymentInfo(false)} className="p-2 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full transition-colors"><X size={18}/></button>
              </div>
              <div className="p-6 flex flex-col items-center">
                 <img src="/pago-movil.jpeg" alt="Datos de Pago" className="w-full max-w-[220px] h-auto object-contain rounded-xl shadow-sm mb-6 border border-slate-200 dark:border-slate-700 bg-white" />
                 
                 <div className="bg-slate-50 dark:bg-slate-900 p-5 rounded-xl w-full border border-slate-100 dark:border-slate-700 mb-5 text-center">
                    <div className="text-sm font-bold text-slate-600 dark:text-slate-400 mb-2">Banco: <span className="font-black text-slate-800 dark:text-white">Banesco 0134</span></div>
                    <div className="text-sm font-bold text-slate-600 dark:text-slate-400 mb-2">Teléfono: <span className="font-black text-slate-800 dark:text-white">04241138092</span></div>
                    <div className="text-sm font-bold text-slate-600 dark:text-slate-400">Cédula: <span className="font-black text-slate-800 dark:text-white">19603402</span></div>
                 </div>

                 <button onClick={copiarDatosPago} className="w-full bg-sky-600 hover:bg-sky-700 text-white font-bold py-3.5 rounded-xl transition-colors shadow-md flex items-center justify-center gap-2">
                   <Copy size={18}/> Copiar Datos al Portapapeles
                 </button>
              </div>
           </div>
        </div>
      )}

      {/* NUEVO: MODAL PARA AMPLIAR LA IMAGEN */}
      {previewImage && (
        <div className="fixed inset-0 z-[300] bg-black/90 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in" onClick={() => setPreviewImage(null)}>
           <button className="absolute top-6 right-6 text-white bg-white/10 hover:bg-red-500 rounded-full p-2 transition-colors"><X size={24}/></button>
           <img src={previewImage} className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl animate-in zoom-in-95 bg-white" alt="Vista Ampliada" onClick={e => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}