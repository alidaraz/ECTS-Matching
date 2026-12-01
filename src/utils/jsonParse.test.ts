import test from 'node:test';
import assert from 'node:assert/strict';
import { safeParseLlmJson } from './jsonParse';

test('safeParseLlmJson parses clean JSON and strips markdown code fences', () => {
  const fenced = '```json\n{\n  "universityName": "University of Bonn",\n  "languageRequirement": "IELTS 6.5 (min 6.0)"\n}\n```';
  const parsed = safeParseLlmJson<{ universityName: string; languageRequirement: string }>(fenced);
  assert.equal(parsed.universityName, 'University of Bonn');
  assert.equal(parsed.languageRequirement, 'IELTS 6.5 (min 6.0)');
});

test('safeParseLlmJson extracts JSON object wrapped in prose commentary', () => {
  const wrapped =
    'Here is the extracted program metadata:\n```json\n{"targetCountry": "Germany", "applicationDeadline": "July 15"}\n```\nVerified via university portal.';
  const parsed = safeParseLlmJson<{ targetCountry: string; applicationDeadline: string }>(wrapped);
  assert.equal(parsed.targetCountry, 'Germany');
  assert.equal(parsed.applicationDeadline, 'July 15');
});

test('safeParseLlmJson gracefully recovers when a large recommendations array is truncated mid-item', () => {
  const truncated = `\`\`\`json
{
  "detectedProfile": { "studentName": "Amina", "graduationYear": "2025" },
  "recommendations": [
    {
      "programTitle": "M.Sc. Computer Science",
      "eligibilityScore": 95,
      "universities": [
        { "universityName": "TU Berlin", "programTitle": "M.Sc. CS", "country": "Germany", "universityMatchScore": 95 },
        { "universityName": "University of Passau", "programTitle": "M.Sc. CS", "country": "Germany", "universityMatchScore": 92 }
      ]
    },
    {
      "programTitle": "M.Sc. Artificial Intelligence",
      "eligibilityScore": 91,
      "universities": [
        { "universityName": "University of Bologna", "programTitle": "M.Sc. AI", "country": "Italy", "universityMatchScore": 91 },
        { "universityName": "FAU Erlangen", "cutoffAndTuition": "Cutoff 2.5 · €0 Tuit`;

  const parsed = safeParseLlmJson<{
    detectedProfile: { studentName: string };
    recommendations: Array<{
      programTitle: string;
      universities: Array<{ universityName: string }>;
    }>;
  }>(truncated);

  assert.equal(parsed.detectedProfile.studentName, 'Amina');
  assert.equal(parsed.recommendations.length, 2);
  assert.equal(parsed.recommendations[0].universities.length, 2);
  assert.equal(parsed.recommendations[1].universities.length, 1);
  assert.equal(parsed.recommendations[1].universities[0].universityName, 'University of Bologna');
});

