/// <reference types="vite/client" />
import { expect, test } from "vitest";

import descriptorSource from "../libdivecomputer/src/descriptor.c?raw";
import {
  listDescriptors,
  loadLibdivecomputer,
  TRANSPORT_BITS,
} from "../src/libdivecomputer.js";
import { readModel } from "../src/models.js";
import { findUsbIds } from "../src/transports/usb-ids.js";
import { findUsbHidIds, type UsbId } from "../src/transports/usbhid-ids.js";

/** Everything in the source that looks like a pair of USB IDs. */
const CANDIDATES: UsbId[] = Array.from(
  descriptorSource.matchAll(/\{\s*(0x[\da-f]{4})\s*,\s*(0x[\da-f]{4})\s*\}/gi),
  ([, vendorId, productId]) => ({
    vendorId: Number(vendorId),
    productId: Number(productId),
  }),
);

test.each([
  { transport: "usbhid", findIds: findUsbHidIds },
  { transport: "usb", findIds: findUsbIds },
] as const)(
  "every $transport model has exactly the USB IDs that libdivecomputer accepts for it",
  async ({ transport, findIds }) => {
    const lib = await loadLibdivecomputer();
    const descriptors = listDescriptors(lib).filter(
      (descriptor) =>
        lib._dc_descriptor_get_transports(descriptor) &
        TRANSPORT_BITS[transport],
    );
    // A dc_usbhid_desc_t or a dc_usb_desc_t: two unsigned shorts.
    const usbId = lib._malloc(4);

    expect(descriptors).not.toHaveLength(0);
    for (const descriptor of descriptors) {
      const model = readModel(lib, descriptor);
      const accepted = CANDIDATES.filter(({ vendorId, productId }) => {
        lib.HEAPU8.set(
          new Uint8Array(Uint16Array.of(vendorId, productId).buffer),
          usbId,
        );
        return lib._dc_descriptor_filter(
          descriptor,
          TRANSPORT_BITS[transport],
          usbId,
        );
      });
      expect(accepted, model.product).not.toHaveLength(0);
      expect(findIds(model), model.product).toEqual(accepted);
    }
  },
);
