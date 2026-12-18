export const changeDinoSamples = [
  // The two Figure 5 crops have no calibrated ground resolution.
  {
    name: 'LEVIR-CD · 环形建筑新建',
    model: 'changedino-levir', recommendation: 'ChangeDINO(LEVIR-CD)',
    files: ['assets/samples/changedino/levir-T1.png', 'assets/samples/changedino/levir-T2.png'],
  },
  {
    name: 'WHU-CD · 树丛旁住宅新建',
    model: 'changedino-whu', recommendation: 'ChangeDINO(WHU-CD)',
    files: ['assets/samples/changedino/whu-T1.png', 'assets/samples/changedino/whu-T2.png'],
  },
  {
    name: 'SYSU-CD · 村落中央建筑变化',
    model: 'changedino-sysu', recommendation: 'ChangeDINO(SYSU-CD)',
    gsdMeters: 0.5,
    files: ['assets/samples/changedino/sysu-00761-imageA.png', 'assets/samples/changedino/sysu-00761-imageB.png'],
  },
];
