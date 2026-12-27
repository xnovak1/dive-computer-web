import {
  listDescriptors,
  loadLibdivecomputer,
  readName,
  TRANSPORT_BITS,
} from "./libdivecomputer.js";
import { findObstacle, type Obstacle } from "./support.js";
import type { LibdivecomputerModule, Pointer } from "./wasm/libdivecomputer.js";

/**
 * A way of exchanging bytes with a dive computer: Bluetooth Low Energy, serial,
 * USB HID or USB.
 */
export type Transport = "ble" | "serial" | "usbhid" | "usb";

/** A specific vendor and product of dive computer. */
export interface Model {
  vendor: string;
  product: string;
  /**
   * The transports this model can use. Empty when the model only communicates
   * in another way, such as infrared.
   */
  transports: Transport[];
}

/** A model as `listModels` describes it. */
export interface ListedModel extends Model {
  /**
   * Whether a recording of a real download exists for the model, which the tests
   * of this library replay. Any other model that a download can be attempted from
   * is untested, so the download may fail.
   */
  verified: boolean;
  /**
   * Why `downloadDives` cannot work for the model in the current browser: the
   * code of the error that it would fail with. Absent if a download can be
   * attempted.
   */
  obstacle?: Obstacle;
}

/** The models with a recording from a real dive computer in test/recordings. */
const VERIFIED_MODELS: readonly Pick<Model, "vendor" | "product">[] = [
  { vendor: "Shearwater", product: "Peregrine" },
];

const TRANSPORTS = Object.keys(TRANSPORT_BITS) as Transport[];

/** Lists every model known to libdivecomputer, in libdivecomputer's order. */
export async function listModels(): Promise<ListedModel[]> {
  const lib = await loadLibdivecomputer();
  return listDescriptors(lib).map((descriptor) => {
    const model = readModel(lib, descriptor);
    const obstacle = findObstacle(model);
    return {
      ...model,
      verified: isVerified(model),
      ...(obstacle && { obstacle }),
    };
  });
}

function isVerified({ vendor, product }: Model): boolean {
  return VERIFIED_MODELS.some(
    (model) => model.vendor === vendor && model.product === product,
  );
}

export function readModel(
  lib: LibdivecomputerModule,
  descriptor: Pointer,
): Model {
  const bits = lib._dc_descriptor_get_transports(descriptor);
  return {
    ...readName(lib, descriptor),
    transports: TRANSPORTS.filter((name) => bits & TRANSPORT_BITS[name]),
  };
}
