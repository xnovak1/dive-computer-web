import type { DiveComputerDetails } from "./dive-computer-details.js";
import type { Model } from "./models.js";

/**
 * Identifies the newest dive of a complete download from one dive computer, so
 * that the next download knows where to stop. Store it without changing it, for
 * example as JSON.
 */
export interface DownloadMarker {
  /** The vendor of the dive computer. */
  vendor: string;
  /** The product name of the dive computer. */
  product: string;
  /**
   * The serial number of the dive computer. Absent if it did not tell one, in which
   * case the marker has no effect.
   */
  serialNumber?: number;
  /** The `id` of the newest dive. Absent if there were no dives. */
  diveId?: string;
}

/** Creates the marker for a complete download. */
export function createMarker(
  chosen: Model,
  { model = chosen, serialNumber }: DiveComputerDetails,
  diveId?: string,
): DownloadMarker {
  return {
    vendor: model.vendor,
    product: model.product,
    ...(serialNumber !== undefined && { serialNumber }),
    ...(diveId !== undefined && { diveId }),
  };
}

/**
 * Returns the id of the newest dive that the application already has, or undefined
 * if the marker is not known to be from the connected dive computer. Another dive
 * computer can have a dive with the same id, for example one that started in the
 * same second.
 */
export function findKnownDive(
  marker: DownloadMarker,
  chosen: Model,
  details: DiveComputerDetails,
): string | undefined {
  const connected = createMarker(chosen, details);
  const isSame =
    connected.serialNumber !== undefined &&
    marker.serialNumber === connected.serialNumber &&
    marker.vendor === connected.vendor &&
    marker.product === connected.product;
  return isSame ? marker.diveId : undefined;
}
