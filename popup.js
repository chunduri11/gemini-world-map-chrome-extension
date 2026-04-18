import { GEMINI_API_KEY, GEMINI_MODEL } from "./config.js";

const GEOJSON_URL =
  "https://raw.githubusercontent.com/holtzy/D3-graph-gallery/master/DATA/world.geojson";
const REST_COUNTRY_URL = "https://restcountries.com/v3.1/name/";

const mapSvg = document.getElementById("world-map");
const countryNameEl = document.getElementById("country-name");
const countryContentEl = document.getElementById("country-content");

let activePath = null;
let worldFeatures = [];
const countryCache = new Map();

initialize().catch((error) => {
  showError(`Failed to initialize map: ${error.message}`);
});

async function initialize() {
  const worldData = await fetchJson(GEOJSON_URL);
  worldFeatures = worldData.features || [];
  drawMap(worldFeatures);
}

function drawMap(features) {
  mapSvg.innerHTML = "";
  for (const feature of features) {
    const geometry = feature.geometry;
    const name = feature.properties?.name || "Unknown";
    if (!geometry) {
      continue;
    }

    if (geometry.type === "Polygon") {
      const path = createPathFromPolygon(geometry.coordinates, name);
      if (path) {
        mapSvg.appendChild(path);
      }
    } else if (geometry.type === "MultiPolygon") {
      for (const polygon of geometry.coordinates) {
        const path = createPathFromPolygon(polygon, name);
        if (path) {
          mapSvg.appendChild(path);
        }
      }
    }
  }
}

function createPathFromPolygon(polygonCoords, countryName) {
  if (!Array.isArray(polygonCoords) || polygonCoords.length === 0) {
    return null;
  }

  const d = polygonCoords
    .map((ring) =>
      ring
        .map(([lon, lat], index) => {
          const [x, y] = projectMercator(lon, lat);
          return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
        })
        .join(" ") + " Z"
    )
    .join(" ");

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  path.setAttribute("class", "country");
  path.setAttribute("data-country", countryName);
  path.addEventListener("click", () => handleCountryClick(countryName, path));
  return path;
}

function projectMercator(lon, lat) {
  const width = 1100;
  const height = 560;
  const x = ((lon + 180) / 360) * width;
  const latRad = (lat * Math.PI) / 180;
  const mercN = Math.log(Math.tan(Math.PI / 4 + latRad / 2));
  const y = height / 2 - (width * mercN) / (2 * Math.PI);
  const clampedY = Math.max(0, Math.min(height, y));
  return [x, clampedY];
}

async function handleCountryClick(countryName, selectedPath) {
  if (activePath) {
    activePath.classList.remove("active");
  }
  activePath = selectedPath;
  activePath.classList.add("active");

  countryNameEl.textContent = countryName;
  countryContentEl.innerHTML = `<p class="loading">Loading ${countryName} details...</p>`;

  try {
    const countryData = await getCountryData(countryName);
    const aiInsights = await getGeminiInsights(countryData);
    renderCountryInfo(countryData, aiInsights);
  } catch (error) {
    showError(error.message);
  }
}

async function getCountryData(countryName) {
  if (countryCache.has(countryName)) {
    return countryCache.get(countryName);
  }

  const response = await fetch(
    `${REST_COUNTRY_URL}${encodeURIComponent(countryName)}?fullText=true`
  );

  let data;
  if (!response.ok) {
    const fallbackResponse = await fetch(
      `${REST_COUNTRY_URL}${encodeURIComponent(countryName)}`
    );
    if (!fallbackResponse.ok) {
      throw new Error(`Could not find data for ${countryName}.`);
    }
    data = await fallbackResponse.json();
  } else {
    data = await response.json();
  }

  const country = data[0];
  const normalized = {
    name: country.name?.common || countryName,
    flagPng: country.flags?.png || "",
    population: country.population || 0,
    area: country.area || 0,
    region: country.region || "Unknown"
  };
  countryCache.set(countryName, normalized);
  return normalized;
}

async function getGeminiInsights(countryData) {
  const prompt = `Give exactly three concise lines about ${countryData.name}.
Line 1 starts with "Best:" and includes one positive highlight.
Line 2 starts with "Worst:" and includes one challenge or downside.
Line 3 starts with "Fun fact:" and includes one interesting fact.
Keep each line under 20 words.`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    GEMINI_MODEL
  )}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }]
    })
  });

  if (!response.ok) {
    throw new Error("Gemini request failed. Check API key/model access.");
  }

  const result = await response.json();
  const text =
    result.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || "")
      .join("\n")
      .trim() || "";

  return parseInsights(text);
}

function parseInsights(text) {
  const lines = text.split("\n").map((line) => line.trim());
  const bestLine = lines.find((line) => /^best:/i.test(line)) || "Best: Not available.";
  const worstLine =
    lines.find((line) => /^worst:/i.test(line)) || "Worst: Not available.";
  const factLine =
    lines.find((line) => /^fun fact:/i.test(line)) || "Fun fact: Not available.";

  return {
    best: bestLine.replace(/^best:\s*/i, ""),
    worst: worstLine.replace(/^worst:\s*/i, ""),
    funFact: factLine.replace(/^fun fact:\s*/i, "")
  };
}

function renderCountryInfo(countryData, aiInsights) {
  countryNameEl.textContent = countryData.name;
  const population = countryData.population.toLocaleString("en-US");
  const area = `${countryData.area.toLocaleString("en-US")} km²`;

  countryContentEl.innerHTML = `
    <dl class="country-grid">
      <dt>Flag</dt>
      <dd><img class="flag" src="${countryData.flagPng}" alt="Flag of ${escapeHtml(
    countryData.name
  )}"></dd>
      <dt>Population</dt>
      <dd>${population}</dd>
      <dt>Area</dt>
      <dd>${area}</dd>
      <dt>Best thing</dt>
      <dd>${escapeHtml(aiInsights.best)}</dd>
      <dt>Worst thing</dt>
      <dd>${escapeHtml(aiInsights.worst)}</dd>
      <dt>Fun fact</dt>
      <dd>${escapeHtml(aiInsights.funFact)}</dd>
    </dl>
  `;
}

function showError(message) {
  countryContentEl.innerHTML = `<p class="error">${escapeHtml(message)}</p>`;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request failed for ${url}`);
  }
  return response.json();
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
