export function createMockUserModel(users = []) {
  const model = {
    users,
    findOneCalls: [],
    findOneError: null,
    findOne(filter) {
      model.findOneCalls.push(filter);
      return {
        select: async () => {
          if (model.findOneError) throw model.findOneError;
          return (
            model.users.find(
              (user) =>
                user.email === filter.email &&
                (!Object.hasOwn(filter, "isActive") ||
                  user.isActive === filter.isActive)
            ) ?? null
          );
        },
      };
    },
  };

  return model;
}
