// Published methods for evaluation, separate from the executable model catalog.
const riverMethods = [
  [
    ['SegEarth-OV3 · 西安交大 / 中科院，基于 Meta SAM 3', '对配准影像按类别生成变化候选。可试验岸边建筑变化，需用不同水位的河段检查误报。代码公开，底座权重需申请。', 'https://github.com/earth-insights/SegEarth-OV-3'],
  ],
  [
    ['TerraMind · IBM / ESA', '官方提供 Sen1Floods11 洪水分割配置。适合用 Sentinel 多波段或雷达资料评估淹没范围，需匹配波段、预处理和任务权重。', 'https://github.com/IBM/terramind'],
    ['SkySense-VITA · 蚂蚁集团 / 武汉大学，CVPR 2026', '支持光学和 SAR 提示分割。作者已公开论文，推理代码和权重仍列在发布计划中。', 'https://github.com/kang-wu/SkySense-VITA'],
  ],
  [
    ['SAM 3 · Meta', '输入船舶等概念或示例框，返回实例框、掩膜和分数。需申请权重，官方环境使用 CUDA。3.1 更新侧重多目标跟踪，静态航片需单独测小船漏检率。', 'https://github.com/facebookresearch/sam3'],
  ],
  [
    ['SigLIP 2 · Google', '公开 Base 权重（Apache 2.0）。用河流、港区、农田等候选描述给整幅切片排序，可与 UC Merced 分类器比较混合场景的错分。', 'https://huggingface.co/google/siglip2-base-patch16-224'],
  ],
];

function methodList(task) {
  return riverMethods[task].map(([name, note, url]) =>
    '<article class="method-entry"><strong>' + name + '</strong><p>' + note +
    '</p><a class="ref" target="_blank" rel="noopener" href="' + url + '">官方资料 ↗</a></article>'
  ).join('');
}
