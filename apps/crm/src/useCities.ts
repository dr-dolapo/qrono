import { useEffect, useState } from "react";
import { api, type City } from "./api";

let cached: City[] | null = null;

/** The cities list (shared, loaded once). Call reloadCities() after adding one. */
export function useCities() {
  const [cities, setCities] = useState<City[]>(cached ?? []);
  useEffect(() => {
    if (cached) return;
    api<{ cities: City[] }>("/cities")
      .then((r) => {
        cached = r.cities;
        setCities(r.cities);
      })
      .catch(() => undefined);
  }, []);
  return cities;
}

export function reloadCities() {
  cached = null;
}
