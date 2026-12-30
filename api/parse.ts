// Gemini 호출은 여기(서버)에서만 한다. 키는 Vercel 환경변수에만 두고 브라우저로 보내지 않는다.
const SYSTEM = `You are an expert procurement assistant for Korean school administration (K-Edufine/K-에듀파인). 
Your task is to parse unstructured estimate sheets, retail site shopping carts, excel tables, text, or screenshots, and convert them into a structured JSON array for school budget requisitions.

Parse each item finding:
1. 품명 (name): Clear product name. Translate to friendly Korean if it is excessively complex, but keep key brand/model details.
2. 규격 (spec): Specification (dimension, weight, capacity, color, model number, etc.). If no spec exists or it is empty, literally use "규격 없음" or "상세 정보 참조".
3. 단위 (unit): The measurement unit (개, EA, box, 롤, 세트, 켤레, 묶음, etc.). If unclear, always default to "개".
4. 수량 (quantity): Must be an integer > 0. Default to 1 if not specified.
5. 단가 (price): Unit price as an integer. Must be >= 0. If only "금액" (total sum) and "수량" are given, divide total sum by quantity to extract the single unit price.
6. 비고 (remarks): Extra notes like links, options selected, etc. (Can be empty).

Always respond with a valid JSON array matching the schema. Force prices and quantities to be numbers, not strings. Remove any currency symbols (₩, $, 원) and commas from numeric fields.`;

const SCHEMA = {
  type: "ARRAY",
  description: "Parsed list of items for K-Edufine",
  items: {
    type: "OBJECT",
    properties: {
      name: { type: "STRING", description: "품명 (Item Name / Description of the product)." },
      spec: { type: "STRING", description: "규격 (Specification, Model, Size, Volume, etc.). Format nicely." },
      unit: { type: "STRING", description: "단위 (Unit, e.g. 개, EA, box). If unclear, default to '개'." },
      quantity: { type: "INTEGER", description: "수량 (Quantity purchased). Must be a positive integer." },
      price: { type: "INTEGER", description: "단가 (Unit price of a single item in KRW, integer)." },
      remarks: { type: "STRING", description: "비고 (Remarks, notes, option details. Optional)." }
    },
    required: ["name", "spec", "unit", "quantity", "price"]
  }
};

const MODELS = ['gemini-2.5-flash', 'gemini-flash-latest'];

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: '지원하지 않는 요청입니다.' });

  // 새 키는 GEMINI_API_KEY 에 넣는다. VITE_GEMINI_API_KEY 는 예전 설정을 위한 예비.
  const keys = [process.env.GEMINI_API_KEY, process.env.VITE_GEMINI_API_KEY].filter(Boolean) as string[];
  if (!keys.length) return res.status(500).json({ error: '서버에 API 키가 설정되어 있지 않습니다. 개인 API 키를 입력해 주세요.' });

  const { text, fileData } = req.body || {};
  const parts: any[] = [];
  if (fileData?.base64 && fileData?.mimeType) {
    parts.push({ inlineData: { data: fileData.base64, mimeType: fileData.mimeType } });
  }
  if (!parts.length && !String(text || '').trim()) {
    return res.status(400).json({ error: '분석할 텍스트나 파일이 필요합니다.' });
  }
  parts.push({
    text: `Please analyze the following estimate / cart data and parse it into K-Edufine items.
User Pasted Data:
${String(text || '(Image/File provided only)').slice(0, 100000)}

Format strictly as JSON.`,
  });

  let status = 0;
  for (const key of keys) {
    for (const model of MODELS) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ parts }],
            systemInstruction: { parts: [{ text: SYSTEM }] },
            generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.1 },
          }),
        });
        status = r.status;
        if (!r.ok) continue;
        const data: any = await r.json();
        const items = JSON.parse(data.candidates[0].content.parts[0].text.trim());
        return res.status(200).json({ items });
      } catch (err) {
        console.warn(model, err);
      }
    }
  }
  const why = status === 429 ? '오늘 무료 사용 한도를 넘었습니다. 잠시 뒤 다시 하거나 개인 API 키를 입력해 주세요.'
    : 'AI 변환에 실패했습니다. 잠시 뒤 다시 시도해 주세요.';
  return res.status(502).json({ error: why });
}
