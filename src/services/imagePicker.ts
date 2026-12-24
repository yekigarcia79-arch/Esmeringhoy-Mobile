/**
 * The gallery picker and the square crop, backed by EsmImagePicker.
 *
 * The native side does the decoding: a content:// URI from the system picker
 * is only readable while the process holds the grant, and a 12 MP photo has
 * no business crossing the bridge as a bitmap. `pick` answers a downscaled
 * preview for the crop sheet; `crop` takes the square the listener framed —
 * in preview pixels — and answers the 256 px JPEG data URL that is uploaded.
 */
import { NativeModules } from 'react-native';

export interface PickedImage {
  uri: string;
  /** Preview dimensions, oriented upright. */
  width: number;
  height: number;
  origWidth: number;
  origHeight: number;
  /** A JPEG data URL of the preview, for the crop sheet. */
  dataUrl: string;
}

export interface CroppedImage {
  dataUrl: string;
  width: number;
  height: number;
}

interface EsmImagePicker {
  pick(): Promise<PickedImage | null>;
  crop(x: number, y: number, size: number, out: number): Promise<CroppedImage>;
}

const native = NativeModules.EsmImagePicker as EsmImagePicker | undefined;

export const imagePicker = {
  available: Boolean(native),
  /** Resolves null when the picker is dismissed without a picture. */
  pick: (): Promise<PickedImage | null> => {
    if (!native) return Promise.reject(new Error('This build cannot open the gallery.'));
    return native.pick();
  },
  crop: (x: number, y: number, size: number, out = 256): Promise<CroppedImage> => {
    if (!native) return Promise.reject(new Error('This build cannot crop pictures.'));
    return native.crop(x, y, size, out);
  },
};
