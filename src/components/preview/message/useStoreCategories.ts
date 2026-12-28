import { useMessageBox } from "../../../contexts/MessageBoxContext";
import { useLocalization } from "../../../localization/LocalizationContext";

/** Runs a change of the categories. They hold what cannot be found elsewhere: a failure must not go unnoticed. */
export function useStoreCategories(): (change: () => void) => boolean {
  const { t } = useLocalization();
  const { showMessage } = useMessageBox();
  return (change) => {
    try {
      change();
      return true;
    } catch (error) {
      console.error("Message", "Category not saved", error);
      showMessage(t("MessageCategory"), t("MessageCategoryFailed"));
      return false;
    }
  };
}
