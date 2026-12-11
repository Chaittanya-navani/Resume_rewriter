import { CUSTOM_TEMPLATE_STATE_ID } from "../../src/models/CustomTemplateState.js";

const clone = (value) => structuredClone(value);

const duplicateKeyError = () =>
  Object.assign(new Error("Duplicate custom-template ID"), { code: 11000 });

export function createMockCustomTemplateModels({
  templates = [],
  state,
} = {}) {
  const records = new Map(templates.map((template) => [template.id, clone(template)]));
  const states = new Map();
  if (state) states.set(CUSTOM_TEMPLATE_STATE_ID, clone(state));

  const TemplateModel = {
    records,
    async find() {
      return [...records.values()].map(clone);
    },
    async findOne({ id }) {
      const record = records.get(id);
      return record ? clone(record) : null;
    },
    async create(template) {
      if (records.has(template.id)) throw duplicateKeyError();
      const record = clone(template);
      records.set(record.id, record);
      return clone(record);
    },
    async updateOne({ id }, update, { upsert = false } = {}) {
      if (records.has(id)) {
        return { matchedCount: 1, upsertedCount: 0 };
      }
      if (!upsert) return { matchedCount: 0, upsertedCount: 0 };
      const record = clone(update.$setOnInsert || {});
      record.id = id;
      records.set(id, record);
      return { matchedCount: 0, upsertedCount: 1 };
    },
    async deleteOne({ id }) {
      return { deletedCount: records.delete(id) ? 1 : 0 };
    },
  };

  const StateModel = {
    states,
    async findOne({ _id }) {
      const record = states.get(_id);
      return record ? clone(record) : null;
    },
    async findOneAndUpdate({ _id }, update, { upsert = false } = {}) {
      let record = states.get(_id);
      if (!record && upsert) {
        record = { _id };
        Object.assign(record, clone(update.$setOnInsert || {}));
      }
      if (!record) return null;
      Object.assign(record, clone(update.$set || {}));
      states.set(_id, record);
      return clone(record);
    },
    async updateOne(filter, update) {
      const record = states.get(filter._id);
      if (!record) return { matchedCount: 0, modifiedCount: 0 };
      for (const [key, value] of Object.entries(filter)) {
        if (key !== "_id" && record[key] !== value) {
          return { matchedCount: 0, modifiedCount: 0 };
        }
      }
      Object.assign(record, clone(update.$set || {}));
      states.set(filter._id, record);
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };

  return { StateModel, TemplateModel };
}
