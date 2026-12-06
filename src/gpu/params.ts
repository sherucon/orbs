export interface StarParams {
  amplitude: number;
  frequency: number;
  rotationRate: number;
  blur: number;
  displacement: number;
  amount: number;
  size: number;
  complexity: number;
  evolution: number;
  pinning: number;
  offset: number;
  direction: number;
  lensX: number;
  lensY: number;
  lensSize: number;
  lensBevel: number;
  lensRefraction: number;
  lensFalloff: number;
  lensDispersion: number;
}

export const INITIAL_PARAMS: StarParams = {
  amplitude: 0.06,
  frequency: 1.0,
  rotationRate: 90,
  blur: 11,
  displacement: 30,
  amount: 100,
  size: 15,
  complexity: 1,
  evolution: 1.0,
  pinning: 0,
  offset: -100,
  direction: 270,
  lensX: 0,
  lensY: 0,
  lensSize: 38,
  lensBevel: 50,
  lensRefraction: 175,
  lensFalloff: 2,
  lensDispersion: 0.5,
};
