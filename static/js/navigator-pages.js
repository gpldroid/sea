(() => {
  "use strict";
  const config = window.SEA_CONFIG || {};
  const pageNode = document.querySelector("[data-page]");
  if (!pageNode) return;
  const page = pageNode.dataset.page || "overview";
  const $ = id => document.getElementById(id);
  const set = (id, value) => { const node = $(id); if (node) node.textContent = value; };
  const number = (value, digits = 1) => Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : "—";
  const safe = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const latitude = Number(config.latitude ?? 30);
  const longitude = Number(config.longitude ?? -10);
  const aisEndpoint = String(config.digitrafficProxyUrl || "").trim();
  const aisLatitude = 60.17;
  const aisLongitude = 24.94;
  const windUnit = () => localStorage.getItem("sea:navigator:wind-unit") || "kmh";
  const waveUnit = () => localStorage.getItem("sea:navigator:wave-unit") || "m";
  const windConvert = value => windUnit() === "kn" ? value * 0.539957 : windUnit() === "ms" ? value / 3.6 : value;
  const windLabel = () => windUnit() === "kn" ? "kn" : windUnit() === "ms" ? "m/s" : "km/h";
  const waveConvert = value => waveUnit() === "ft" ? value * 3.28084 : value;
  const waveLabel = () => waveUnit() === "ft" ? "ft" : "m";
  let vessels = [];
  let weather = null;
  let marine = null;

  async function fetchVessels() {
    if (!aisEndpoint) throw new Error("AIS endpoint is not configured");
    const url = new URL(aisEndpoint, window.location.href);
    url.searchParams.set("lat", aisLatitude.toFixed(3));
    url.searchParams.set("lon", aisLongitude.toFixed(3));
    url.searchParams.set("radius", "250");
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("AIS service HTTP " + response.status);
    const payload = await response.json();
    const features = payload.data?.features ?? payload.features;
    if (!Array.isArray(features)) throw new Error("AIS response did not contain vessel features");
    vessels = features.map(feature => {
      const properties = feature.properties || {};
      const coordinates = feature.geometry?.coordinates || [];
      const mmsi = String(feature.mmsi ?? properties.mmsi ?? "");
      const lat = Number(coordinates[1]);
      const lon = Number(coordinates[0]);
      if (!mmsi || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      const sog = Number(properties.sog);
      const cog = Number(properties.cog);
      const timestamp = Number(properties.timestampExternal);
      return {mmsi, name:properties.name || properties.shipName || "MMSI " + mmsi, lat, lon, speed:Number.isFinite(sog) && sog < 102.3 ? sog : null, course:Number.isFinite(cog) && cog < 360 ? cog : null, timestamp:Number.isFinite(timestamp) ? timestamp : null, destination:properties.destination || "—", type:properties.shipType || properties.shipTypeCode || "—"};
    }).filter(Boolean);
    return vessels;
  }

  async function fetchWeather() {
    const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
    forecastUrl.search = new URLSearchParams({latitude:String(latitude),longitude:String(longitude),current:"wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m",hourly:"wind_speed_10m,wind_gusts_10m,temperature_2m",wind_speed_unit:"kmh",forecast_days:"2",timezone:"auto"}).toString();
    const marineUrl = new URL("https://marine-api.open-meteo.com/v1/marine");
    marineUrl.search = new URLSearchParams({latitude:String(latitude),longitude:String(longitude),current:"wave_height,wave_direction,wave_period,sea_surface_temperature",hourly:"wave_height,wave_period",forecast_days:"2",timezone:"auto"}).toString();
    const responses = await Promise.all([fetch(forecastUrl,{headers:{accept:"application/json"}}),fetch(marineUrl,{headers:{accept:"application/json"}})]);
    if (!responses[0].ok || !responses[1].ok) throw new Error("Weather provider returned HTTP " + responses.find(r=>!r.ok).status);
    [weather,marine] = await Promise.all(responses.map(r=>r.json()));
    return {weather,marine};
  }

  function currentReadings() {
    const w = weather?.current || {};
    const m = marine?.current || {};
    const wind = Number(w.wind_speed_10m);
    const wave = Number(m.wave_height);
    return {wind:Number.isFinite(wind)?wind:null,windDirection:Number(w.wind_direction_10m),gust:Number(w.wind_gusts_10m),temperature:Number(m.sea_surface_temperature),wave:Number.isFinite(wave)?wave:null,waveDirection:Number(m.wave_direction),period:Number(m.wave_period)};
  }

  function renderOverview() {
    const values = currentReadings();
    if (values.wind !== null) {
      const display = windConvert(values.wind);
      set("overview-wind",number(display)+" "+windLabel());
      set("overview-wind-reading",number(display)+" "+windLabel());
      set("overview-wind-direction","Direction "+number(values.windDirection,0)+"°");
      set("overview-wind-detail","Direction "+number(values.windDirection,0)+"°");
    }
    if (values.wave !== null) {
      set("overview-wave",number(waveConvert(values.wave))+" "+waveLabel());
      set("overview-wave-reading",number(waveConvert(values.wave))+" "+waveLabel());
      set("overview-wave-direction","Direction "+number(values.waveDirection,0)+"°");
      set("overview-wave-detail","Direction "+number(values.waveDirection,0)+"°");
    }
    if (Number.isFinite(values.temperature)) set("overview-temperature",number(values.temperature)+" °C");
    const updated = weather?.current?.time ? new Date(weather.current.time).toLocaleString(undefined,{hour:"2-digit",minute:"2-digit",day:"2-digit",month:"short"}) : "—";
    set("overview-weather-updated",updated);
    set("overview-weather-status","Forecast reference: "+latitude.toFixed(2)+"°, "+longitude.toFixed(2)+"° · Open-Meteo");
    const alerts=[];
    if (values.wind !== null && values.wind > 46.3) alerts.push("High wind");
    if (values.wave !== null && values.wave > 2.5) alerts.push("High waves");
    set("overview-alert-count",String(alerts.length));
    set("overview-alert-status",alerts.length ? "Threshold exceeded" : "No configured threshold exceeded");
    set("overview-safety-title",alerts.length ? "Conditions need attention" : "No threshold alert detected");
    set("overview-safety-copy",alerts.length ? alerts.join(" · ") : "No high-wind or high-wave threshold alert from the latest response.");
  }

  function vesselDetailsUrl(mmsi) {
    return (config.vesselDetailsUrl || "../vessel-details/") + "?mmsi=" + encodeURIComponent(mmsi);
  }

  function renderVessels() {
    const body = $("vessels-table-body");
    if (!body) return;
    const query = ($("vessels-search")?.value || "").trim().toLowerCase();
    const sort = $("vessels-sort")?.value || "name";
    const pageSize = 10;
    const currentPage = Number(body.dataset.page || 1);
    const filtered = vessels.filter(v => (v.name+" "+v.mmsi).toLowerCase().includes(query));
    filtered.sort((a,b) => sort === "speed" ? (b.speed ?? -1)-(a.speed ?? -1) : sort === "updated" ? (b.timestamp ?? 0)-(a.timestamp ?? 0) : a.name.localeCompare(b.name));
    const pages = Math.max(1,Math.ceil(filtered.length/pageSize));
    const pageNumber = Math.min(currentPage,pages);
    body.dataset.page = String(pageNumber);
    const rows = filtered.slice((pageNumber-1)*pageSize,pageNumber*pageSize);
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="6" class="table-message">No vessel records were returned for this reference area.</td></tr>';
    } else {
      body.innerHTML = rows.map(v => {
        const updated = v.timestamp ? new Date(v.timestamp).toLocaleString(undefined,{hour:"2-digit",minute:"2-digit",day:"2-digit",month:"short"}) : "—";
        return '<tr><td><div class="vessel-cell"><span class="vessel-cell-icon"><svg class="nav-icon"><use href="#i-ship"/></svg></span><span><strong>'+safe(v.name)+'</strong><small>MMSI '+safe(v.mmsi)+'</small></span></div></td><td>'+number(v.lat,3)+'°, '+number(v.lon,3)+'°</td><td>'+(v.speed===null?"—":number(v.speed,1)+" kn")+'</td><td>'+(v.course===null?"—":number(v.course,0)+"°")+'</td><td>'+safe(updated)+'</td><td><a class="table-action" href="'+vesselDetailsUrl(v.mmsi)+'">Details <span>↗</span></a></td></tr>';
      }).join("");
    }
    set("vessels-result-count",filtered.length+" vessels");
    set("vessels-page-label","Page "+pageNumber+" of "+pages);
    const previous=$("vessels-prev"),next=$("vessels-next");
    if(previous)previous.disabled=pageNumber<=1;
    if(next)next.disabled=pageNumber>=pages;
  }

  async function renderVesselDetail() {
    const mmsi = new URLSearchParams(window.location.search).get("mmsi");
    if (!mmsi) { set("vessel-detail-status","No MMSI was provided. Return to the vessel list and choose a record."); return; }
    if (!aisEndpoint) { set("vessel-detail-status","The AIS endpoint is not configured for this deployment."); return; }
    set("detail-vessel-name","Loading vessel metadata…");
    set("detail-vessel-mmsi","MMSI "+mmsi);
    try {
      const url = new URL(aisEndpoint,window.location.href);
      url.pathname=url.pathname.replace(/\/ais\/?$/,"/vessel");
      url.search=new URLSearchParams({mmsi}).toString();
      const response=await fetch(url,{headers:{accept:"application/json"}});
      if(!response.ok)throw new Error("Vessel metadata HTTP "+response.status);
      const payload=await response.json();
      const vessel=payload.vessel || payload;
      set("detail-vessel-name",vessel.name || vessel.shipName || "MMSI "+mmsi);
      set("detail-vessel-speed",vessel.sog==null?"—":number(vessel.sog)+" kn");
      set("detail-vessel-course",vessel.cog==null?"—":number(vessel.cog,0)+"°");
      set("detail-vessel-heading",vessel.heading==null?"—":number(vessel.heading,0)+"°");
      set("detail-vessel-nav",vessel.navStat ?? vessel.navStatus ?? "Unknown");
      set("detail-vessel-destination",vessel.destination || "—");
      set("detail-vessel-type",vessel.shipType || vessel.shipTypeCode || "—");
      set("detail-vessel-lat",vessel.latitude==null?"—":number(vessel.latitude,5));
      set("detail-vessel-lon",vessel.longitude==null?"—":number(vessel.longitude,5));
      set("detail-vessel-state","AIS metadata");
      set("vessel-detail-status","Metadata supplied by the configured AIS proxy. Position fields may be unavailable if the provider does not return them.");
    } catch(error) {
      console.warn("SEA vessel details failed:",error);
      set("detail-vessel-state","Unavailable");
      set("vessel-detail-status","The vessel metadata service could not return this record. Try again later or inspect its latest position on the live map.");
    }
  }

  function renderWeather() {
    const values=currentReadings();
    if(values.wind!==null){
      set("weather-page-wind",number(windConvert(values.wind))+" "+windLabel());
      set("weather-page-wind-direction","Direction "+number(values.windDirection,0)+"°");
      set("weather-page-gust","Wind gust "+number(windConvert(values.gust))+" "+windLabel());
    }
    if(values.wave!==null){
      set("weather-page-wave",number(waveConvert(values.wave))+" "+waveLabel());
      set("weather-page-wave-period","Wave period "+number(values.period)+" s");
    }
    if(Number.isFinite(values.temperature))set("weather-page-temperature",number(values.temperature)+" °C");
    const currentTime=weather?.current?.time;
    set("weather-page-updated",currentTime?new Date(currentTime).toLocaleString():"Current values");
    const body=$("weather-forecast-body");
    if(!body)return;
    const times=weather?.hourly?.time || [];
    const waveHeights=marine?.hourly?.wave_height || [];
    const periods=marine?.hourly?.wave_period || [];
    const windSpeeds=weather?.hourly?.wind_speed_10m || [];
    const gusts=weather?.hourly?.wind_gusts_10m || [];
    const temps=weather?.hourly?.temperature_2m || [];
    const start=times.findIndex(time=>Date.parse(time)>=Date.now()-3600000);
    const indices=Array.from({length:24},(_,i)=>start+i).filter(i=>i>=0&&i<times.length);
    body.innerHTML=indices.length?indices.map(i=>'<tr><td>'+safe(new Date(times[i]).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}))+'</td><td>'+number(windConvert(windSpeeds[i]))+' '+windLabel()+'</td><td>'+number(windConvert(gusts[i]))+' '+windLabel()+'</td><td>'+number(waveConvert(waveHeights[i]))+' '+waveLabel()+'</td><td>'+number(periods[i])+' s</td><td>'+number(temps[i])+' °C</td></tr>').join(""):'<tr><td colspan="6" class="table-message">Hourly forecast is unavailable for this location.</td></tr>';
    set("weather-forecast-status","Open-Meteo · "+indices.length+" forecast hours");
  }

  function renderAlerts() {
    const values=currentReadings();
    const list=$("alerts-list");
    if(!list)return;
    const alerts=[];
    if(values.wind!==null&&values.wind>46.3)alerts.push({title:"High wind threshold exceeded",detail:"Wind speed is "+number(values.wind)+" km/h (configured awareness threshold: 46.3 km/h)."});
    if(values.wave!==null&&values.wave>2.5)alerts.push({title:"High wave threshold exceeded",detail:"Wave height is "+number(values.wave)+" m (configured awareness threshold: 2.5 m)."});
    if(!alerts.length){
      list.innerHTML='<div class="alert-item alert-item--success"><span class="alert-item-icon"><svg class="nav-icon"><use href="#i-shield"/></svg></span><span><strong>No configured threshold alert detected</strong><small>Latest valid values did not exceed SEA’s informational wind and wave thresholds. This is not an official all-clear.</small></span></div>';
    }else{
      list.innerHTML=alerts.map(alert=>'<div class="alert-item alert-item--warning"><span class="alert-item-icon"><svg class="nav-icon"><use href="#i-alerts"/></svg></span><span><strong>'+safe(alert.title)+'</strong><small>'+safe(alert.detail)+'</small></span></div>').join("");
    }
    set("alerts-refresh-state","Updated");
    set("alerts-updated",weather?.current?.time?new Date(weather.current.time).toLocaleString():"Latest response");
  }

  function renderAnalytics() {
    const values=currentReadings();
    set("analytics-vessel-count",String(vessels.length));
    if(values.wind!==null){set("analytics-wind",number(windConvert(values.wind))+" "+windLabel());set("analytics-wind-direction","Direction "+number(values.windDirection,0)+"°");}
    if(values.wave!==null)set("analytics-wave",number(waveConvert(values.wave))+" "+waveLabel());
    const chart=$("analytics-chart");
    if(!chart)return;
    const times=weather?.hourly?.time||[];
    const winds=weather?.hourly?.wind_speed_10m||[];
    const waves=marine?.hourly?.wave_height||[];
    const start=times.findIndex(time=>Date.parse(time)>=Date.now()-3600000);
    const indexes=Array.from({length:12},(_,i)=>start+i).filter(i=>i>=0&&i<times.length);
    if(!indexes.length){chart.innerHTML='<p class="chart-empty">Hourly forecast is unavailable for this reference point.</p>';return;}
    const maxWind=Math.max(1,...indexes.map(i=>Number(winds[i])||0));
    const maxWave=Math.max(0.5,...indexes.map(i=>Number(waves[i])||0));
    chart.innerHTML=indexes.map(i=>{
      const wind=Math.max(2,((Number(winds[i])||0)/maxWind)*100);
      const wave=Math.max(2,((Number(waves[i])||0)/maxWave)*70);
      const time=new Date(times[i]).toLocaleTimeString([],{hour:"2-digit"});
      return '<div class="chart-column"><div class="chart-column-bars"><span class="chart-bar" style="height:'+wind+'%"></span><span class="chart-bar chart-bar--wave" style="height:'+wave+'%"></span></div><small>'+safe(time)+'</small></div>';
    }).join("");
  }

  function setupSettings() {
    const wind=$("setting-wind-unit"),wave=$("setting-wave-unit");
    if(!wind||!wave)return;
    wind.value=windUnit();wave.value=waveUnit();
    const motion=$("setting-motion-value");
    if(motion)motion.textContent=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches?"Reduced motion enabled":"System preference";
    $("settings-save")?.addEventListener("click",()=>{
      localStorage.setItem("sea:navigator:wind-unit",wind.value);
      localStorage.setItem("sea:navigator:wave-unit",wave.value);
      set("settings-status","Preferences saved on this device.");
    });
    $("settings-reset")?.addEventListener("click",()=>{
      localStorage.removeItem("sea:navigator:wind-unit");
      localStorage.removeItem("sea:navigator:wave-unit");
      wind.value="kmh";wave.value="m";
      set("settings-status","Preferences reset.");
    });
  }

  async function init() {
    if(page==="settings"){setupSettings();return;}
    const needsVessels=["overview","vessels","analytics"].includes(page);
    const needsWeather=["overview","weather","alerts","analytics"].includes(page);
    const tasks=[];
    if(needsVessels)tasks.push(fetchVessels().then(()=>{
      set("overview-vessel-count",String(vessels.length));
      set("overview-vessel-status",vessels.length?"Returned by Digitraffic":"No vessels in Finland / Baltic reference area");
      renderVessels();renderAnalytics();
    }).catch(error=>{
      console.warn("SEA AIS page request failed:",error);
      set("overview-vessel-count","—");set("overview-vessel-status","AIS data unavailable");
      set("vessels-data-status","AIS data is temporarily unavailable: "+error.message);
      if ($("vessels-table-body")) $("vessels-table-body").innerHTML = '<tr><td colspan="6" class="table-message">AIS data is temporarily unavailable.</td></tr>';
    }));
    if(needsWeather)tasks.push(fetchWeather().then(()=>{
      renderOverview();renderWeather();renderAlerts();renderAnalytics();
    }).catch(error=>{
      console.warn("SEA weather page request failed:",error);
      set("overview-weather-status","Marine weather is temporarily unavailable.");
      set("weather-forecast-status","Forecast unavailable");
      set("weather-forecast-body",'<tr><td colspan="6" class="table-message">Marine forecast is temporarily unavailable.</td></tr>');
      set("alerts-refresh-state","Data unavailable");
      if ($("alerts-list")) $("alerts-list").innerHTML = '<div class="empty-state"><strong>Weather data unavailable</strong><p>Retry later when the provider is responding.</p></div>';
    }));
    await Promise.all(tasks);
    if(page==="vessels"){
      set("vessels-data-status",vessels.length?"Loaded "+vessels.length+" AIS records":"No vessel records returned for the Finland / Baltic reference area.");
      $("vessels-search")?.addEventListener("input",()=>{const body=$("vessels-table-body");if(body)body.dataset.page="1";renderVessels();});
      $("vessels-sort")?.addEventListener("change",renderVessels);
      $("vessels-prev")?.addEventListener("click",()=>{const body=$("vessels-table-body");if(body){body.dataset.page=String(Math.max(1,Number(body.dataset.page||1)-1));renderVessels();}});
      $("vessels-next")?.addEventListener("click",()=>{const body=$("vessels-table-body");if(body){body.dataset.page=String(Number(body.dataset.page||1)+1);renderVessels();}});
    }
    if(page==="vessel-details")await renderVesselDetail();
  }

  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",()=>init(),{once:true});else init();
})();