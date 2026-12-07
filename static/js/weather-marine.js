(() => {
  "use strict";

  const lang = document.documentElement.lang || window.SEA_CONFIG?.language || "ar";
  const isArabic = lang.toLowerCase().startsWith("ar");
  const t = (ar, en) => isArabic ? ar : en;
  const $ = (id) => document.getElementById(id);
  const drawer = $("detail-drawer");
  if (!drawer || window.SEA_WEATHER_MARINE) return;

  const state = { request: 0, lastPoint: null };
  const fields = {
    wind: $("detail-wind"),
    windDirection: $("detail-wind-direction"),
    wave: $("detail-wave"),
    waveDirection: $("detail-wave-direction"),
    temperature: $("detail-temperature"),
    gust: $("detail-gust"),
    status: $("drawer-status"),
    updated: $("weather-updated")
  };

  function setStatus(message, kind = "") {
    if (!fields.status) return;
    fields.status.textContent = message;
    fields.status.dataset.state = kind;
  }

  function number(value, digits = 1) {
    return Number.isFinite(value) ? value.toFixed(digits) : "—";
  }

  function directionName(degrees) {
    if (!Number.isFinite(degrees)) return "—";
    const points = isArabic
      ? ["شمال", "شمال شرق", "شرق", "جنوب شرق", "جنوب", "جنوب غرب", "غرب", "شمال غرب"]
      : ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    return points[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
  }

  function setArrow(id, degrees, label) {
    const arrow = $(id);
    if (!arrow) return;
    arrow.style.setProperty("--direction", Number.isFinite(degrees) ? degrees + "deg" : "0deg");
    arrow.setAttribute("aria-label", Number.isFinite(degrees) ? label + " " + Math.round(degrees) + "°" : label);
    arrow.hidden = !Number.isFinite(degrees);
  }

  function windColor(speed) {
    if (!Number.isFinite(speed)) return "wind-unknown";
    if (speed < 10) return "wind-calm";
    if (speed < 20) return "wind-moderate";
    if (speed < 30) return "wind-fresh";
    return "wind-strong";
  }

  function renderSafetyWarning(windSpeed, waveHeight) {
    const banner = $("marine-safety-warning");
    const title = $("marine-safety-title");
    const message = $("marine-safety-message");
    if (!banner || !title || !message) return;
    const hazards = [];
    if (Number.isFinite(windSpeed) && windSpeed > 25) {
      hazards.push(t("رياح قوية: " + windSpeed.toFixed(1) + " عقدة (الحد 25)", "Gale: " + windSpeed.toFixed(1) + " kn (threshold 25)"));
    }
    if (Number.isFinite(waveHeight) && waveHeight > 2.5) {
      hazards.push(t("أمواج عالية: " + waveHeight.toFixed(1) + " م (الحد 2.5)", "High swell: " + waveHeight.toFixed(1) + " m (threshold 2.5)"));
    }
    banner.hidden = hazards.length === 0;
    banner.dataset.level = hazards.length ? "warning" : "";
    title.textContent = hazards.length
      ? t("تحذير سلامة بحرية · MARINE WARNING", "MARINE GALE / SWELL WARNING")
      : "";
    message.textContent = hazards.join(" · ");
  }

  function renderHourly(weather, marine) {
    const body = $("hourly-forecast-body");
    const section = $("hourly-forecast");
    if (!body || !section) return;
    body.replaceChildren();

    const times = weather.hourly?.time || [];
    const marineTimes = marine.hourly?.time || [];
    const start = times.findIndex((time) => new Date(time).getTime() >= Date.now() - 60 * 60 * 1000);
    const first = Math.max(0, start);
    const rows = times.slice(first, first + 24);
    if (!rows.length) {
      section.hidden = true;
      return;
    }

    const marineIndex = new Map(marineTimes.map((time, index) => [time, index]));
    rows.forEach((time, offset) => {
      const wi = first + offset;
      const mi = marineIndex.get(time);
      const speed = weather.hourly.wind_speed_10m?.[wi];
      const gust = weather.hourly.wind_gusts_10m?.[wi];
      const temp = weather.hourly.temperature_2m?.[wi];
      const windDir = weather.hourly.wind_direction_10m?.[wi];
      const wave = mi === undefined ? null : marine.hourly.wave_height?.[mi];
      const wavePeriod = mi === undefined ? null : marine.hourly.wave_period?.[mi];
      const tr = document.createElement("tr");
      const values = [
        new Date(time).toLocaleTimeString(isArabic ? "ar" : "en", { hour: "2-digit", minute: "2-digit", hour12: false }),
        number(speed, 0),
        number(gust, 0),
        number(wave, 1),
        number(wavePeriod, 0),
        number(temp, 0)
      ];
      values.forEach((value, index) => {
        const td = document.createElement("td");
        td.textContent = value;
        if (index === 1) td.className = windColor(speed);
        if (index === 1 && Number.isFinite(windDir)) td.title = t("اتجاه الرياح: ", "Wind direction: ") + Math.round(windDir) + "°";
        tr.append(td);
      });
      body.append(tr);
    });
    section.hidden = false;
  }

  async function load(latitude, longitude) {
    const request = ++state.request;
    state.lastPoint = { latitude, longitude };
    setStatus(t("جارٍ تحميل بيانات الرياح والأمواج…", "Loading wind and wave conditions…"), "loading");
    renderSafetyWarning(null, null);
    if (fields.updated) fields.updated.textContent = "—";
    ["detail-wind", "detail-wind-direction", "detail-wave", "detail-wave-direction", "detail-temperature", "detail-gust"].forEach((id) => {
      const node = $(id); if (node) node.textContent = "—";
    });
    const body = $("hourly-forecast-body");
    if (body) body.replaceChildren();
    if ($("hourly-forecast")) $("hourly-forecast").hidden = true;

    const common = { latitude: String(latitude), longitude: String(longitude), timezone: "auto", forecast_days: "2" };
    const weatherParams = new URLSearchParams({
      ...common,
      current: "temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
      hourly: "temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
      wind_speed_unit: "kn"
    });
    const marineParams = new URLSearchParams({
      ...common,
      current: "wave_height,wave_direction,wave_period,sea_surface_temperature",
      hourly: "wave_height,wave_direction,wave_period"
    });

    try {
      const weatherProxyUrl = String(window.SEA_CONFIG?.weatherProxyUrl || "").trim();
      let weather, marine;
      if (weatherProxyUrl) {
        const proxyUrl = new URL(weatherProxyUrl);
        proxyUrl.searchParams.set("lat", String(Number(latitude.toFixed(3))));
        proxyUrl.searchParams.set("lon", String(Number(longitude.toFixed(3))));
        const response = await fetch(proxyUrl.toString(), { headers: { "Accept": "application/json" } });
        if (!response.ok) throw new Error("Weather proxy HTTP " + response.status);
        const payload = await response.json();
        weather = payload.weather;
        marine = payload.marine;
        if (!weather || !marine) throw new Error("Invalid weather proxy response");
      } else {
        const [weatherResponse, marineResponse] = await Promise.all([
          fetch("https://api.open-meteo.com/v1/forecast?" + weatherParams),
          fetch("https://marine-api.open-meteo.com/v1/marine?" + marineParams)
        ]);
        if (!weatherResponse.ok) throw new Error("Weather API HTTP " + weatherResponse.status);
        if (!marineResponse.ok) throw new Error("Marine API HTTP " + marineResponse.status);
        [weather, marine] = await Promise.all([weatherResponse.json(), marineResponse.json()]);
      }
      if (request !== state.request) return;

      const w = weather.current || {};
      const m = marine.current || {};
      const windSpeed = w.wind_speed_10m;
      const windDirection = w.wind_direction_10m;
      const waveHeight = m.wave_height;
      const waveDirection = m.wave_direction;
      const gust = w.wind_gusts_10m;
      const temp = w.temperature_2m;
      const marineAvailable = Number.isFinite(waveHeight) || Number.isFinite(waveDirection);
      renderSafetyWarning(windSpeed, waveHeight);

      if (fields.wind) fields.wind.textContent = Number.isFinite(windSpeed) ? number(windSpeed) + " kn" : "—";
      if (fields.windDirection) fields.windDirection.textContent = Number.isFinite(windDirection) ? Math.round(windDirection) + "° · " + directionName(windDirection) : "—";
      if (fields.wave) fields.wave.textContent = Number.isFinite(waveHeight) ? number(waveHeight) + " m" : "—";
      if (fields.waveDirection) fields.waveDirection.textContent = Number.isFinite(waveDirection) ? Math.round(waveDirection) + "° · " + directionName(waveDirection) : "—";
      if (fields.temperature) fields.temperature.textContent = Number.isFinite(temp) ? number(temp) + "°C" : "—";
      if (fields.gust) fields.gust.textContent = Number.isFinite(gust) ? number(gust) + " kn" : "—";
      setArrow("wind-direction-arrow", windDirection, t("اتجاه الرياح", "Wind direction"));
      setArrow("wave-direction-arrow", waveDirection, t("اتجاه الموج", "Wave direction"));

      if (fields.updated) {
        fields.updated.textContent = w.time ? new Date(w.time).toLocaleTimeString(isArabic ? "ar" : "en", { hour: "2-digit", minute: "2-digit" }) : "—";
      }
      renderHourly(weather, marine);

      if (!marineAvailable) {
        setStatus(t("بيانات الرياح متاحة، لكن لا تتوفر قراءة بحرية لهذه الإحداثيات. قد تكون النقطة على اليابسة أو خارج تغطية النموذج البحري.", "Wind data is available, but marine readings are unavailable at these coordinates. The point may be on land or outside marine model coverage."), "notice");
      } else {
        setStatus(t("تم تحديث البيانات من Open‑Meteo. التوقعات تعرض الساعات الـ24 القادمة.", "Updated from Open‑Meteo. Forecast shows the next 24 hours."), "success");
      }
    } catch (error) {
      if (request !== state.request) return;
      console.warn("SEA marine weather request failed:", error);
      setStatus(t("تعذر تحميل بيانات الطقس الآن. تحقق من الاتصال وحاول تحديد النقطة مجدداً.", "Weather data could not be loaded. Check your connection and select the point again."), "error");
    }
  }

  window.addEventListener("sea:location-selected", (event) => {
    const point = event.detail || {};
    const latitude = Number(point.latitude);
    const longitude = Number(point.longitude);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) load(latitude, longitude);
  });

  window.SEA_WEATHER_MARINE = { load, getLastPoint: () => state.lastPoint };
})();
