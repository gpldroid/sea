(() => {
  "use strict";
  const config = window.SEA_CONFIG || {};
  const lang = document.documentElement.lang || config.language || "ar";
  const ar = lang.startsWith("ar");
  const t = (a,e) => ar ? a : e;
  const $ = (id) => document.getElementById(id);
  const app = $("sea-app");
  const mapEl = $("sea-map");
  if (!app || !mapEl) return;

  const ports = [
    {name:"طنجة المتوسط · المغرب",nameEn:"Tangier Med · Morocco",lat:35.889,lng:-5.504},
    {name:"ميناء الدار البيضاء · المغرب",nameEn:"Port of Casablanca · Morocco",lat:33.604,lng:-7.612},
    {name:"ميناء أكادير · المغرب",nameEn:"Port of Agadir · Morocco",lat:30.423,lng:-9.612},
    {name:"جبل طارق",nameEn:"Gibraltar",lat:36.140,lng:-5.353},
    {name:"ميناء الجزيرة الخضراء · إسبانيا",nameEn:"Port of Algeciras · Spain",lat:36.132,lng:-5.439},
    {name:"ميناء روتردام · هولندا",nameEn:"Port of Rotterdam · Netherlands",lat:51.949,lng:4.143},
    {name:"ميناء سنغافورة",nameEn:"Port of Singapore",lat:1.264,lng:103.840},
    {name:"قناة السويس · مصر",nameEn:"Suez Canal · Egypt",lat:30.457,lng:32.350},
    {name:"ميناء مرسيليا · فرنسا",nameEn:"Port of Marseille · France",lat:43.342,lng:5.342}
  ];
  const styles = {
    night: config.mapStyle || "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
    day: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json"
  };
  let map;
  let selectedMarker;
  let activePoint = {lat:Number(config.latitude ?? 30),lng:Number(config.longitude ?? -10)};
  let weatherRequest = 0;
  let currentTheme = "night";
  let weatherLayerEnabled = true;
  let vesselsLayerEnabled = false;

  const fmtCoord = (lat,lng) => `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? "N" : "S"}  ${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? "E" : "W"}`;
  const set = (id,value) => { const node=$(id); if(node) node.textContent=value; };
  const showDrawer = () => {
    $("detail-drawer").classList.add("is-open");
    $("detail-drawer").setAttribute("aria-hidden","false");
    $("map-hint").classList.add("is-hidden");
  };
  const closeDrawer = () => {
    $("detail-drawer").classList.remove("is-open");
    $("detail-drawer").setAttribute("aria-hidden","true");
  };
  const updateCoords = (lat,lng) => {
    set("map-coordinates",fmtCoord(lat,lng));
    set("drawer-coordinates",fmtCoord(lat,lng));
  };
  const placeMarker = (lng,lat) => {
    if (selectedMarker) selectedMarker.remove();
    const el=document.createElement("div");
    el.className="sea-point-marker";
    el.setAttribute("aria-label",t("الموقع المحدد","Selected location"));
    el.style.cssText="width:16px;height:16px;border:2px solid #eafffb;border-radius:50%;background:#58d8c4;box-shadow:0 0 0 6px #58d8c433,0 0 18px #58d8c4;cursor:pointer";
    selectedMarker=new maplibregl.Marker({element:el,anchor:"center"}).setLngLat([lng,lat]).addTo(map);
  };
  const fetchWeather = async (lat,lng) => {
    const request=++weatherRequest;
    set("drawer-status",t("جارٍ جلب بيانات الطقس البحري…","Fetching marine weather…"));
    ["detail-wind","detail-wind-direction","detail-wave","detail-wave-direction","detail-temperature","detail-gust"].forEach(id=>set(id,"—"));
    const weatherURL=new URL("https://api.open-meteo.com/v1/forecast");
    weatherURL.search=new URLSearchParams({latitude:lat,longitude:lng,current:"wind_speed_10m,wind_direction_10m,wind_gusts_10m",wind_speed_unit:"kn",timezone:"auto"}).toString();
    const marineURL=new URL("https://marine-api.open-meteo.com/v1/marine");
    marineURL.search=new URLSearchParams({latitude:lat,longitude:lng,current:"wave_height,wave_direction,sea_surface_temperature",timezone:"auto"}).toString();
    try{
      const responses=await Promise.all([fetch(weatherURL),fetch(marineURL)]);
      if(responses.some(r=>!r.ok))throw new Error("Open-Meteo request failed");
      const [weather,marine]=await Promise.all(responses.map(r=>r.json()));
      if(request!==weatherRequest)return;
      const w=weather.current||{},m=marine.current||{};
      set("detail-wind",Number.isFinite(w.wind_speed_10m)?`${w.wind_speed_10m.toFixed(1)} kn`:"—");
      set("detail-wind-direction",Number.isFinite(w.wind_direction_10m)?`${Math.round(w.wind_direction_10m)}° · ${t("اتجاه الرياح","Wind direction")}`:"—");
      set("detail-wave",Number.isFinite(m.wave_height)?`${m.wave_height.toFixed(1)} m`:"—");
      set("detail-wave-direction",Number.isFinite(m.wave_direction)?`${Math.round(m.wave_direction)}° · ${t("اتجاه الموج","Wave direction")}`:"—");
      set("detail-temperature",Number.isFinite(m.sea_surface_temperature)?`${m.sea_surface_temperature.toFixed(1)}°C`:"—");
      set("detail-gust",Number.isFinite(w.wind_gusts_10m)?`${w.wind_gusts_10m.toFixed(1)} kn`:"—");
      set("weather-updated",w.time?new Date(w.time).toLocaleTimeString(ar?"ar":"en",{hour:"2-digit",minute:"2-digit"}):"—");
      set("drawer-status",t("مصدر البيانات: Open-Meteo · انقر على الخريطة لتحديث الموقع.","Source: Open-Meteo · Click the map to update the location."));
    }catch(error){
      console.warn("SEA weather lookup failed:",error);
      if(request===weatherRequest)set("drawer-status",t("تعذر جلب بيانات الطقس لهذا الموقع حالياً.","Marine weather is unavailable for this location right now."));
    }
  };
  const selectPoint = (lat,lng,options={}) => {
    if(!Number.isFinite(lat)||!Number.isFinite(lng)||lat < -90||lat > 90||lng < -180||lng > 180)return;
    activePoint={lat,lng};
    updateCoords(lat,lng);
    if(options.fly!==false)map.flyTo({center:[lng,lat],zoom:Math.max(map.getZoom(),options.zoom||5),duration:900});
    if(options.marker!==false)placeMarker(lng,lat);
    $("weather-details").hidden=false;
    $("vessel-details").hidden=true;
    set("drawer-eyebrow",t("نقطة بحرية محددة","SELECTED SEA POINT"));
    set("drawer-title",options.title||t("تفاصيل الموقع","Location details"));
    set("drawer-kind",options.kind||t("بحر","SEA"));
    set("data-source","OPEN-METEO");
    showDrawer();
    fetchWeather(lat,lng);
    window.dispatchEvent(new CustomEvent("sea:location-selected",{detail:{latitude:lat,longitude:lng}}));
  };
  const selectVessel = (vessel,lat,lng) => {
    activePoint={lat,lng};
    updateCoords(lat,lng);
    $("weather-details").hidden=true;
    $("vessel-details").hidden=false;
    set("drawer-eyebrow",t("تعريف السفينة","VESSEL IDENTIFICATION"));
    set("drawer-title",vessel.name||vessel.shipName||t("سفينة","Vessel"));
    set("drawer-kind","AIS");
    set("vessel-name",vessel.name||vessel.shipName||"—");
    set("vessel-mmsi",vessel.mmsi||vessel.MMSI||"—");
    set("vessel-speed",vessel.speed!=null?`${vessel.speed} kn`:"—");
    set("vessel-destination",vessel.destination||"—");
    set("vessel-type",vessel.type||vessel.shipType||"—");
    set("data-source","AIS STREAM");
    showDrawer();
    map.flyTo({center:[lng,lat],zoom:Math.max(map.getZoom(),7),duration:850});
    window.dispatchEvent(new CustomEvent("sea:vessel-selected",{detail:{...vessel,latitude:lat,longitude:lng}}));
  };
  const searchForm=$("sea-search-form"),searchInput=$("sea-search"),results=$("search-results");
  const renderResults=(query)=>{
    const q=query.trim().toLocaleLowerCase();
    if(!q){results.hidden=true;return;}
    const found=ports.filter(p=>(p.name+" "+p.nameEn).toLocaleLowerCase().includes(q)).slice(0,5);
    results.replaceChildren();
    found.forEach(port=>{
      const button=document.createElement("button");button.type="button";button.className="search-result";button.setAttribute("role","option");
      const name=document.createElement("strong");name.textContent=ar?port.name:port.nameEn;
      const coords=document.createElement("small");coords.textContent=fmtCoord(port.lat,port.lng);
      button.append(name,coords);button.addEventListener("click",()=>{results.hidden=true;searchInput.value=ar?port.name:port.nameEn;selectPoint(port.lat,port.lng,{title:ar?port.name:port.nameEn,kind:t("ميناء","PORT")});});
      results.append(button);
    });
    results.hidden=found.length===0;
  };
  searchInput.addEventListener("input",()=>renderResults(searchInput.value));
  searchForm.addEventListener("submit",event=>{
    event.preventDefault();
    const query=searchInput.value.trim();
    const pair=query.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if(pair){results.hidden=true;selectPoint(Number(pair[1]),Number(pair[2]),{title:t("إحداثيات مخصصة","Custom coordinates")});return;}
    const match=ports.find(p=>(p.name+" "+p.nameEn).toLocaleLowerCase().includes(query.toLocaleLowerCase()));
    if(match){results.hidden=true;selectPoint(match.lat,match.lng,{title:ar?match.name:match.nameEn,kind:t("ميناء","PORT")});return;}
    renderResults(query);
  });
  document.addEventListener("click",event=>{if(!searchForm.contains(event.target))results.hidden=true;});
  $("drawer-close").addEventListener("click",closeDrawer);
  $("zoom-in").addEventListener("click",()=>map.zoomIn());
  $("zoom-out").addEventListener("click",()=>map.zoomOut());
  $("locate-me").addEventListener("click",()=>{
    if(!navigator.geolocation){set("drawer-status",t("تحديد الموقع غير مدعوم في هذا المتصفح.","Geolocation is not supported by this browser."));return;}
    navigator.geolocation.getCurrentPosition(position=>selectPoint(position.coords.latitude,position.coords.longitude,{title:t("موقعي الحالي","My current location"),kind:t("موقعي","MY LOCATION")}),error=>{console.warn("Geolocation:",error);set("drawer-status",t("تعذر تحديد موقعك. تحقق من أذونات الموقع.","Unable to get your location. Check browser permissions."));},{enableHighAccuracy:true,timeout:10000,maximumAge:60000});
  });
  $("mobile-tools-toggle").addEventListener("click",event=>{
    const visible=$("mobile-tools-toggle").getAttribute("aria-expanded")==="true";
    $("mobile-tools-toggle").setAttribute("aria-expanded",String(!visible));
    $("sea-toolbar").classList.toggle("is-visible",!visible);
  });
  document.querySelectorAll("[data-layer]").forEach(button=>button.addEventListener("click",()=>{
    const layer=button.dataset.layer;
    if(layer==="night"){
      currentTheme=currentTheme==="night"?"day":"night";
      app.classList.toggle("map-day",currentTheme==="day");
      button.classList.toggle("is-active",currentTheme==="night");
      button.setAttribute("aria-pressed",String(currentTheme==="night"));
      map.setStyle(styles[currentTheme]);
    }else if(layer==="weather"){
      weatherLayerEnabled=!weatherLayerEnabled;
      button.classList.toggle("is-active",weatherLayerEnabled);
      button.setAttribute("aria-pressed",String(weatherLayerEnabled));
      $("weather-details").hidden=!weatherLayerEnabled;
      if(weatherLayerEnabled&&activePoint)fetchWeather(activePoint.lat,activePoint.lng);
    }else if(layer==="vessels"){
      vesselsLayerEnabled=!vesselsLayerEnabled;
      button.classList.toggle("is-active",vesselsLayerEnabled);
      button.setAttribute("aria-pressed",String(vesselsLayerEnabled));
      window.dispatchEvent(new CustomEvent("sea:vessel-layer-toggle",{detail:{enabled:vesselsLayerEnabled}}));
      if(vesselsLayerEnabled)set("drawer-status",t("طبقة السفن جاهزة لاستقبال بيانات AIS من خادم البث.","Vessel layer is ready for AIS data from the configured relay."));
    }
  }));
  window.addEventListener("sea:vessel-selected",event=>{
    const d=event.detail||{};
    if(Number.isFinite(d.latitude)&&Number.isFinite(d.longitude))selectVessel(d,d.latitude,d.longitude);
  });
  window.addEventListener("sea:vessel-feature-click",event=>{
    const d=event.detail||{};
    if(Number.isFinite(d.latitude)&&Number.isFinite(d.longitude))selectVessel(d,d.latitude,d.longitude);
  });

  if(!window.maplibregl){$("map-loading").querySelector("span:last-child").textContent=t("تعذر تحميل مكتبة الخريطة.","Map library failed to load.");return;}
  try{
    map=new maplibregl.Map({container:mapEl,style:styles.night,center:[activePoint.lng,activePoint.lat],zoom:Number(config.zoom??3),minZoom:1.5,maxZoom:18,attributionControl:true,renderWorldCopies:true});
    map.addControl(new maplibregl.NavigationControl({showCompass:true,showZoom:false}),"top-right");
    map.on("load",()=>{
      $("map-loading").classList.add("is-hidden");
      setTimeout(()=>$("map-loading").remove(),350);
      map.getCanvas().setAttribute("aria-label",t("الخريطة البحرية؛ استخدم الأسهم للتنقل والتكبير.","Marine map; use arrow keys to pan and zoom."));
      window.dispatchEvent(new CustomEvent("sea:map-ready",{detail:{map}}));
    });
    map.on("click",event=>{
      const feature=map.queryRenderedFeatures(event.point).find(f=>f.layer?.id?.includes("vessel"));
      if(feature){const p=feature.properties||{};selectVessel(p,event.lngLat.lat,event.lngLat.lng);}
      else selectPoint(event.lngLat.lat,event.lngLat.lng);
    });
    map.on("mousemove",event=>updateCoords(event.lngLat.lat,event.lngLat.lng));
    map.on("error",event=>{if(event.error)console.warn("MapLibre:",event.error.message);});
    map.on("style.load",()=>window.dispatchEvent(new CustomEvent("sea:map-style-ready",{detail:{map,theme:currentTheme}})));
  }catch(error){
    console.error("SEA map initialization failed:",error);
    $("map-loading").querySelector("span:last-child").textContent=t("حدث خطأ أثناء تهيئة الخريطة.","The map could not be initialized.");
  }
  window.SEA_MAP_API={get map(){return map;},selectPoint,selectVessel,getActivePoint:()=>({...activePoint}),getLayers:()=>({weather:weatherLayerEnabled,vessels:vesselsLayerEnabled,theme:currentTheme})};
})();