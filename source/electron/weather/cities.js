// A small offline city catalogue keeps the city picker usable without sending
// free-form text or coordinates to a geocoding service. Coordinates are city
// centres, not the user's position.
const CITIES = Object.freeze([
  { id: "beijing", name: "北京", province: "北京", latitude: 39.9042, longitude: 116.4074 },
  { id: "shanghai", name: "上海", province: "上海", latitude: 31.2304, longitude: 121.4737 },
  { id: "tianjin", name: "天津", province: "天津", latitude: 39.3434, longitude: 117.3616 },
  { id: "chongqing", name: "重庆", province: "重庆", latitude: 29.563, longitude: 106.5516 },
  { id: "guangzhou", name: "广州", province: "广东", latitude: 23.1291, longitude: 113.2644 },
  { id: "shenzhen", name: "深圳", province: "广东", latitude: 22.5431, longitude: 114.0579 },
  { id: "chengdu", name: "成都", province: "四川", latitude: 30.5728, longitude: 104.0668 },
  { id: "hangzhou", name: "杭州", province: "浙江", latitude: 30.2741, longitude: 120.1551 },
  { id: "nanjing", name: "南京", province: "江苏", latitude: 32.0603, longitude: 118.7969 },
  { id: "wuhan", name: "武汉", province: "湖北", latitude: 30.5928, longitude: 114.3055 },
  { id: "xian", name: "西安", province: "陕西", latitude: 34.3416, longitude: 108.9398 },
  { id: "suzhou", name: "苏州", province: "江苏", latitude: 31.2989, longitude: 120.5853 },
  { id: "zhengzhou", name: "郑州", province: "河南", latitude: 34.7466, longitude: 113.6254 },
  { id: "changsha", name: "长沙", province: "湖南", latitude: 28.2282, longitude: 112.9388 },
  { id: "qingdao", name: "青岛", province: "山东", latitude: 36.0671, longitude: 120.3826 },
  { id: "shenyang", name: "沈阳", province: "辽宁", latitude: 41.8057, longitude: 123.4315 },
  { id: "dalian", name: "大连", province: "辽宁", latitude: 38.914, longitude: 121.6147 },
  { id: "xiamen", name: "厦门", province: "福建", latitude: 24.4798, longitude: 118.0894 },
  { id: "fuzhou", name: "福州", province: "福建", latitude: 26.0745, longitude: 119.2965 },
  { id: "jinan", name: "济南", province: "山东", latitude: 36.6512, longitude: 117.1201 },
  { id: "hefei", name: "合肥", province: "安徽", latitude: 31.8206, longitude: 117.2272 },
  { id: "kunming", name: "昆明", province: "云南", latitude: 25.0389, longitude: 102.7183 },
  { id: "nanchang", name: "南昌", province: "江西", latitude: 28.682, longitude: 115.8579 },
  { id: "guiyang", name: "贵阳", province: "贵州", latitude: 26.647, longitude: 106.6302 },
  { id: "nanning", name: "南宁", province: "广西", latitude: 22.817, longitude: 108.3665 },
  { id: "haikou", name: "海口", province: "海南", latitude: 20.044, longitude: 110.1999 },
  { id: "taiyuan", name: "太原", province: "山西", latitude: 37.8706, longitude: 112.5489 },
  { id: "shijiazhuang", name: "石家庄", province: "河北", latitude: 38.0428, longitude: 114.5149 },
  { id: "harbin", name: "哈尔滨", province: "黑龙江", latitude: 45.8038, longitude: 126.535 },
  { id: "changchun", name: "长春", province: "吉林", latitude: 43.8171, longitude: 125.3235 },
  { id: "hohhot", name: "呼和浩特", province: "内蒙古", latitude: 40.8424, longitude: 111.749 },
  { id: "urumqi", name: "乌鲁木齐", province: "新疆", latitude: 43.8256, longitude: 87.6168 },
  { id: "lanzhou", name: "兰州", province: "甘肃", latitude: 36.0611, longitude: 103.8343 },
  { id: "xining", name: "西宁", province: "青海", latitude: 36.6171, longitude: 101.7782 },
  { id: "yinchuan", name: "银川", province: "宁夏", latitude: 38.4872, longitude: 106.2309 },
  { id: "lhasa", name: "拉萨", province: "西藏", latitude: 29.652, longitude: 91.1721 },
  { id: "hongkong", name: "香港", province: "香港", latitude: 22.3193, longitude: 114.1694 },
  { id: "macau", name: "澳门", province: "澳门", latitude: 22.1987, longitude: 113.5439 },
  { id: "taipei", name: "台北", province: "台湾", latitude: 25.033, longitude: 121.5654 },
  { id: "ningbo", name: "宁波", province: "浙江", latitude: 29.8683, longitude: 121.544 },
  { id: "wuxi", name: "无锡", province: "江苏", latitude: 31.4912, longitude: 120.3119 },
  { id: "zhuhai", name: "珠海", province: "广东", latitude: 22.271, longitude: 113.5767 },
  { id: "dongguan", name: "东莞", province: "广东", latitude: 23.0207, longitude: 113.7518 },
  { id: "foshan", name: "佛山", province: "广东", latitude: 23.0215, longitude: 113.1214 },
  { id: "wenzhou", name: "温州", province: "浙江", latitude: 27.9949, longitude: 120.6994 },
  { id: "yantai", name: "烟台", province: "山东", latitude: 37.4638, longitude: 121.4479 },
  { id: "luoyang", name: "洛阳", province: "河南", latitude: 34.6197, longitude: 112.454 },
  { id: "guilin", name: "桂林", province: "广西", latitude: 25.2736, longitude: 110.29 },
  { id: "sanya", name: "三亚", province: "海南", latitude: 18.2528, longitude: 109.5119 },
  { id: "shantou", name: "汕头", province: "广东", latitude: 23.3535, longitude: 116.682 },
]);

const CITY_BY_ID = new Map(CITIES.map((city) => [city.id, city]));

function listCities() {
  return CITIES.map((city) => ({ ...city }));
}

function findCity(id) {
  const city = CITY_BY_ID.get(id);
  return city ? { ...city } : null;
}

module.exports = { listCities, findCity };
