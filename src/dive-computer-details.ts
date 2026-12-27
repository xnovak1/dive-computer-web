import { listDescriptors } from "./libdivecomputer.js";
import { readModel, type Model } from "./models.js";
import type { LibdivecomputerModule, Pointer } from "./wasm/libdivecomputer.js";

/**
 * What a dive computer says about itself. A value that it did not tell is absent.
 */
export interface DiveComputerDetails {
  /**
   * Tells dive computers of the same model apart. The dive computer may write it
   * in another way: the Shearwater models send eight hexadecimal digits.
   */
  serialNumber?: number;
  /** The version as one number. How to read it depends on the model. */
  firmware?: number;
  /**
   * Can differ from the chosen model. Absent if libdivecomputer does not know the
   * model, or cannot tell it from a similar one that was not chosen either.
   */
  model?: Model;
}

/** Takes the numbers of a dc_event_devinfo_t, whether signed or unsigned. */
export type ReadDetails = (
  modelNumber: number,
  firmware: number,
  serialNumber: number,
) => DiveComputerDetails;

/** Loads everything that is needed to read the details during a download. */
export function prepareDetails(
  lib: LibdivecomputerModule,
  chosen: Pointer,
): ReadDetails {
  const family = lib._dc_descriptor_get_type(chosen);
  const relatives = listDescriptors(lib)
    .filter((descriptor) => lib._dc_descriptor_get_type(descriptor) === family)
    .map((descriptor) => ({
      number: lib._dc_descriptor_get_model(descriptor),
      isChosen: descriptor === chosen,
      model: readModel(lib, descriptor),
    }));

  function findModel(number: number): Model | undefined {
    const matches = relatives.filter((relative) => relative.number === number);
    const match =
      matches.find(({ isChosen }) => isChosen) ??
      (matches.length === 1 ? matches[0] : undefined);
    return match?.model;
  }

  return (modelNumber, firmware, serialNumber) => {
    const details: DiveComputerDetails = {};
    // libdivecomputer sets the numbers that it does not know to zero.
    if (serialNumber !== 0) details.serialNumber = serialNumber >>> 0;
    if (firmware !== 0) details.firmware = firmware >>> 0;
    const model = findModel(modelNumber);
    if (model) details.model = model;
    return details;
  };
}
