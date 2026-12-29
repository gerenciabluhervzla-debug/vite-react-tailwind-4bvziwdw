import React, { useState, useEffect, useMemo } from 'react';
import { Search, X, Image as ImageIcon, Eye } from 'lucide-react';

export default function ModalCatalogo({ catalogo, stock, isOpen, onClose, onConfirm, dialogs, globalDiscountPercent = 0, isGlobalDiscountActive = false }) {
  const [carrito, setCarrito] = useState({});
  const [totalCotizacion, setTotalCotizacion] = useState(0);
  
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [previewImage, setPreviewImage] = useState(null);

  // FUNCIÓN MAESTRA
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

  // Se eliminó la validación restrictiva de stock. Ahora permite agregar libremente.
  const updateQty = (key, delta) => { 
    setCarrito(prev => { 
      const actual = prev[key] || 0;
      const nuevo = Math.max(0, actual + delta); 

      if(nuevo === 0){
        const c={...prev}; 
        delete c[key]; 
        return c;
      } 
      return {...prev, [key]:nuevo}; 
    }); 
  };

  useEffect(() => {
    let total = 0;
    Object.entries(carrito).forEach(([key, qty]) => {
      const [nombre, pres] = key.split('|');
      let pPrecio = 0;
      catalogo.forEach(c => c.productos.forEach(p => {
        if(p.nombre === nombre) {
          const presIndex = p.presentaciones.indexOf(pres);
          if (presIndex >= 0 && p.precios && p.precios[presIndex] !== undefined) pPrecio = p.precios[presIndex];
        }
      }));
      total += (pPrecio * qty);
    });
    
    const finalTotal = isGlobalDiscountActive ? total * (1 - globalDiscountPercent / 100) : total;
    setTotalCotizacion(finalTotal);
  }, [carrito, catalogo, isGlobalDiscountActive, globalDiscountPercent]);

  const handleConfirm = () => {
    const lineas = [];
    Object.entries(carrito).forEach(([key, qty]) => {
      const [prod, pres] = key.split('|');
      let pPrecio = 0;
      catalogo.forEach(c => c.productos.forEach(p => {
        if(p.nombre === prod) {
          const presIndex = p.presentaciones.indexOf(pres);
          if (presIndex >= 0 && p.precios && p.precios[presIndex] !== undefined) pPrecio = p.precios[presIndex];
        }
      }));
      
      const finalPrice = isGlobalDiscountActive ? pPrecio * (1 - globalDiscountPercent / 100) : pPrecio;
      lineas.push(`- ${qty}x ${prod} (${pres}) ${finalPrice > 0 ? `[$${finalPrice.toFixed(2)} c/u]` : ''}`);
    });
    
    if (lineas.length === 0) {
      if(dialogs) dialogs.alert("Debe seleccionar al menos un producto del Catálogo Visual para confirmar la selección.", "Selección Vacía");
      return;
    }
    
    onConfirm(lineas.join('\n'), carrito); 
    setCarrito({});
  };

  const categoriasDisponibles = useMemo(() => {
    return ['Todos', ...catalogo.filter(c => c.categoria !== 'Complementos Automáticos').map(c => c.categoria)];
  }, [catalogo]);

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

  if (!isOpen) return null; 

  return (
    <div className="fixed inset-0 bg-[#031427]/70 z-[200] flex items-center justify-center p-3 md:p-4">
      <div className="bg-white dark:bg-[#102034] rounded-2xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-[#C3C6D1] dark:border-[#26364A] transition-colors">
        
        <div className="p-4 md:p-5 border-b border-[#C3C6D1]/70 dark:border-[#26364A] bg-white dark:bg-[#102034] transition-colors flex flex-col gap-3">
           <div className="flex justify-between items-center">
             <h2 className="font-display text-lg md:text-xl font-bold flex items-center gap-2.5 text-[#0B1C30] dark:text-white tracking-tight"><Search size={20} className="text-[#006398] dark:text-[#93CCFF]"/> Catálogo Oficial Bluher</h2>
             <button type="button" onClick={onClose} className="p-2 bg-[#EFF4FF] dark:bg-[#1B2B3F] rounded-lg hover:bg-[#DCE9FF] dark:hover:bg-[#26364A] transition-colors text-[#43474F] dark:text-slate-300"><X size={18}/></button>
           </div>
           
           <div className="flex flex-col md:flex-row gap-3 items-center">
             <div className="relative w-full md:w-1/2">
                <Search size={16} className="absolute left-3 top-3 text-slate-400" />
                <input 
                  type="text" 
                  placeholder="Buscar producto por nombre..." 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-4 py-2.5 text-sm rounded-lg bg-[#F8F9FF] dark:bg-[#0B1C30] border border-[#C3C6D1] dark:border-[#26364A] outline-none focus:border-[#006398] dark:focus:border-[#93CCFF] text-[#0B1C30] dark:text-white font-medium transition-colors"
                />
             </div>
             <div className="flex overflow-x-auto w-full md:w-1/2 gap-1.5 pb-1 md:pb-0">
               {categoriasDisponibles.map(cat => (
                 <button 
                   type="button"
                   key={cat} 
                   onClick={() => setSelectedCategory(cat)}
                   className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${selectedCategory === cat ? 'bg-[#001E40] dark:bg-[#006398] text-white shadow-sm' : 'bg-[#EFF4FF] dark:bg-[#0B1C30] text-[#43474F] dark:text-slate-300 hover:bg-[#DCE9FF] dark:hover:bg-[#1B2B3F]'}`}
                 >
                   {cat}
                 </button>
               ))}
             </div>
           </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-[#F8F9FF] dark:bg-[#031427] grid grid-cols-1 md:grid-cols-2 gap-6 transition-colors">
           {catalogFiltered.length === 0 ? (
             <div className="col-span-full text-center py-20 text-slate-400 font-semibold">No se encontraron productos.</div>
           ) : catalogFiltered.map(c => (
              <div key={c.categoria} className="space-y-3">
                 <h3 className="text-[11px] font-semibold uppercase text-[#43474F] dark:text-slate-400 tracking-wider border-b border-[#C3C6D1]/70 dark:border-[#26364A] pb-1.5">{c.categoria}</h3>
                 {c.productos.map(p => (
                    <div key={p.nombre} className="bg-white dark:bg-[#102034] p-4 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] shadow-card space-y-2.5 transition-all">
                       <div className="font-display font-bold text-sm text-[#0B1C30] dark:text-white">{p.nombre}</div>
                       {p.presentaciones.map((pres, i) => {
                          const k = `${p.nombre}|${pres}`; const q = carrito[k] || 0;
                          const disp = stock ? (typeof stock[k] === 'object' ? stock[k].envios : (stock[k]||0)) : 0;
                          
                          const rawUrl = (p.imagenes && p.imagenes[i]) ? p.imagenes[i] : (i === 0 && p.imagen ? p.imagen : null);
                          const imageUrl = getDirectUrl(rawUrl);
                          
                          const originalPrice = p.precios && p.precios[i] !== undefined ? p.precios[i] : 0;
                          const discountedPrice = originalPrice * (1 - globalDiscountPercent / 100);

                          return (
                            <div key={pres} className="flex justify-between items-center bg-[#F8F9FF] dark:bg-[#0B1C30] p-2.5 rounded-lg border border-[#C3C6D1]/60 dark:border-[#26364A] transition-colors gap-3">
                               
                               <div className="flex items-center gap-3 w-full min-w-0">
                                  {imageUrl ? (
                                    <div className="relative group w-11 h-11 rounded-lg overflow-hidden border border-[#C3C6D1] dark:border-[#26364A] shrink-0 bg-white cursor-pointer" onClick={() => setPreviewImage(imageUrl)}>
                                       <img src={imageUrl} alt={pres} className="w-full h-full object-cover transition-transform group-hover:scale-105" />
                                       <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                          <Eye size={15} className="text-white" />
                                       </div>
                                    </div>
                                  ) : (
                                    <div className="w-11 h-11 rounded-lg bg-[#EFF4FF] dark:bg-[#1B2B3F] flex items-center justify-center shrink-0 border border-[#C3C6D1]/60 dark:border-[#26364A]">
                                       <ImageIcon size={15} className="text-slate-400"/>
                                    </div>
                                  )}
                                  
                                  <div className="flex flex-col min-w-0">
                                    <span className="font-semibold text-[11px] text-[#43474F] dark:text-slate-400 uppercase tracking-wide leading-none mb-1">{pres}</span>
                                    <div className="flex items-baseline gap-2 font-mono tabular-nums">
                                       {isGlobalDiscountActive ? (
                                         <>
                                           <span className="font-bold text-pink-600 dark:text-pink-400 text-sm leading-none">${discountedPrice.toFixed(2)}</span>
                                           <span className="text-[11px] text-slate-400 line-through">${originalPrice}</span>
                                         </>
                                       ) : (
                                         <span className="font-bold text-[#006C4A] dark:text-[#68DBA9] text-sm leading-none">${originalPrice}</span>
                                       )}
                                       <span className={`text-[11px] font-semibold ${disp === 0 ? 'text-[#BF0715] dark:text-[#FFB4AB]' : 'text-[#006398] dark:text-[#93CCFF]'}`}>Stock: {disp}</span>
                                    </div>
                                  </div>
                               </div>

                               <div className="flex items-center gap-1.5 bg-white dark:bg-[#102034] p-1 rounded-lg border border-[#C3C6D1] dark:border-[#26364A] shrink-0">
                                  <button type="button" onClick={()=>updateQty(k,-1)} className="w-7 h-7 flex items-center justify-center font-bold text-slate-500 hover:text-[#0B1C30] dark:hover:text-white rounded hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] transition-colors">-</button>
                                  <span className="font-mono tabular-nums font-bold w-6 text-center text-[#0B1C30] dark:text-white text-sm">{q}</span>
                                  <button type="button" onClick={()=>updateQty(k,1)} className="w-7 h-7 flex items-center justify-center font-bold text-[#006398] dark:text-[#93CCFF] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] rounded transition-colors">+</button>
                               </div>
                            </div>
                          )
                       })}
                    </div>
                 ))}
              </div>
           ))}
        </div>
        
        <div className="p-4 md:p-5 border-t border-[#C3C6D1]/70 dark:border-[#26364A] flex justify-between items-center gap-4 bg-white dark:bg-[#102034] transition-colors">
          <div className="font-mono tabular-nums text-xs md:text-sm font-semibold text-[#43474F] dark:text-slate-300">
            Artículos: <span className="text-[#0B1C30] dark:text-white font-bold">{Object.values(carrito).reduce((a,b)=>a+b,0)}</span> &nbsp;|&nbsp; Total: <span className="text-[#003366] dark:text-[#93CCFF] font-bold text-base">${totalCotizacion.toFixed(2)}</span>
          </div>
          <button type="button" onClick={handleConfirm} className="bg-[#001E40] hover:bg-[#003366] dark:bg-[#006398] dark:hover:bg-[#0284C7] text-white px-6 py-2.5 rounded-xl font-semibold shadow-sm transition-all text-sm">Añadir a la Orden</button>
        </div>
      </div>

      {/* MODAL PARA AMPLIAR LA IMAGEN */}
      {previewImage && (
        <div className="fixed inset-0 z-[300] bg-black/90 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in" onClick={() => setPreviewImage(null)}>
           <button className="absolute top-6 right-6 text-white bg-white/10 hover:bg-red-500 rounded-full p-2 transition-colors"><X size={24}/></button>
           <img src={previewImage} className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl animate-in zoom-in-95 bg-white" alt="Vista Ampliada" onClick={e => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}