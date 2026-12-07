(() => {
  "use strict";
  const config = window.SEA_CONFIG || {};
  const lang = config.language || document.documentElement.lang || "en";
  const isArabic = lang === "ar";
  const text = (ar, en) => isArabic ? ar : en;
  const number = (value, digits = 1) => Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : "—";
  const setText = (id, value) => { const node = document.getElementById(id); if (node) node.textContent = value; };
  const mapNode = document.getElementById("map");
  if (mapNode && window.maplibregl) {
    try {
      const map = new maplibregl.Map({container:mapNode,style:config.mapStyle || "https://demotiles.maplibre.org/style.json",center:[Number(config.longitude ?? -10),Number(config.latitude ?? 30)],zoom:Number(config.zoom ?? 3),attributionControl:true});
      map.addControl(new maplibregl.NavigationControl({showCompass:true}),"top-right");
      map.on("load",()=>document.getElementById("map-status")?.remove());
      map.on("mousemove",event=>{
        const node=document.getElementById("map-coordinates"); if(!node)return;
        const {lng,lat}=event.lngLat;
        node.textContent=`${Math.abs(lat).toFixed(2)}° ${lat>=0?"N":"S"} / ${Math.abs(lng).toFixed(2)}° ${lng>=0?"E":"W"}`;
      });
      map.on("click",event=>loadMarineWeather(event.lngLat.lat,event.lngLat.lng));
      map.on("error",event=>{
        const status=document.getElementById("map-status");
        if(status&&event.error)status.textContent=text("تعذر تحميل بعض موارد الخريطة.","Some map resources could not be loaded.");
      });
    } catch(error) {
      console.error("SEA map initialization failed:",error);
      setText("map-status",text("تعذر تهيئة الخريطة.","The map could not be initialized."));
    }
  } else if(mapNode) setText("map-status",text("مكتبة الخرائط غير متاحة.","Map library unavailable."));

  async function loadMarineWeather(latitude,longitude) {
    const status=document.getElementById("weather-status");
    if(config.weatherEnabled===false)return;
    if(status)status.textContent=text("جارٍ تحديث بيانات الطقس…","Updating marine conditions…");
    const weatherUrl=new URL("https://api.open-meteo.com/v1/forecast");
    weatherUrl.search=new URLSearchParams({latitude,longitude,current:"wind_speed_10m,wind_direction_10m",wind_speed_unit:"kmh",timezone:"auto"}).toString();
    const marineUrl=new URL("https://marine-api.open-meteo.com/v1/marine");
    marineUrl.search=new URLSearchParams({latitude,longitude,current:"wave_height,wave_direction,sea_surface_temperature",timezone:"auto"}).toString();
    try {
      const [wr,mr]=await Promise.all([fetch(weatherUrl),fetch(marineUrl)]);
      if(!wr.ok||!mr.ok)throw new Error("Weather provider returned an error");
      const [weather,marine]=await Promise.all([wr.json(),mr.json()]);
      const w=weather.current||{},m=marine.current||{};
      setText("wind-speed",number(w.wind_speed_10m));
      setText("wind-direction",`${number(w.wind_direction_10m,0)}°`);
      setText("wave-height",number(m.wave_height));
      setText("sea-temperature",number(m.sea_surface_temperature));
      setText("wave-direction",number(m.wave_direction,0));
      setText("weather-updated",w.time?new Date(w.time).toLocaleString(isArabic?"ar":"en",{hour:"2-digit",minute:"2-digit",day:"2-digit",month:"short"}):"—");
      if(status)status.textContent=text("تم التحديث من Open-Meteo. انقر على الخريطة لتغيير الموقع.","Updated from Open-Meteo. Click the map to change location.");
    } catch(error) {
      console.warn("SEA weather request failed:",error);
      if(status)status.textContent=text("بيانات الطقس غير متاحة حالياً لهذه المنطقة.","Marine weather is currently unavailable for this location.");
    }
  }
  if(config.weatherEnabled!==false)loadMarineWeather(Number(config.latitude??30),Number(config.longitude??-10));
  if(config.aisProxyUrl)window.dispatchEvent(new CustomEvent("sea:ais-proxy-configured",{detail:{url:config.aisProxyUrl}}));
})();